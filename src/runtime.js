export function dewRuntime() {
  "use strict";

  /* ----------------------------- vdom helpers ---------------------------- */

  function isVNode(value) {
    return value !== null && typeof value === "object" && typeof value.type === "string";
  }

  function flatten(input, output) {
    const out = output || [];

    for (const item of input) {
      if (item === null || item === undefined || item === true || item === false) continue;

      if (Array.isArray(item)) {
        flatten(item, out);
      } else if (isVNode(item)) {
        out.push(item);
      } else {
        out.push({
          type: "#text",
          props: {},
          children: [],
          value: String(item),
        });
      }
    }

    return out;
  }

  function h(type, props, ...children) {
    const normalizedProps = props || {};
    return {
      type,
      props: normalizedProps,
      children: flatten(children),
      key: normalizedProps.key == null ? null : normalizedProps.key,
      el: null,
    };
  }

  function each(list, renderItem) {
    if (!Array.isArray(list)) return [];
    return list.map(renderItem);
  }

  function when(condition, renderThen, renderElse) {
    if (condition) return renderThen();
    return renderElse ? renderElse() : null;
  }

  // Common bubbling events are handled by one root listener per type instead
  // of one listener per element. Less memory and faster list construction.
  const DELEGATED_EVENTS = new Set([
    "click",
    "dblclick",
    "input",
    "change",
    "submit",
    "keydown",
    "keyup",
    "keypress",
    "mousedown",
    "mouseup",
    "pointerdown",
    "pointerup",
  ]);

  /* ------------------------------ reactivity ----------------------------- */

  const reactiveCache = new WeakMap();

  function reactive(value, onChange) {
    if (value === null || typeof value !== "object") return value;

    const cached = reactiveCache.get(value);
    if (cached) return cached;

    const proxy = new Proxy(value, {
      get(target, key, receiver) {
        if (key === "__dewRaw") return target;
        const result = Reflect.get(target, key, receiver);
        if (result !== null && typeof result === "object") {
          return reactive(result, onChange);
        }
        return result;
      },

      set(target, key, newValue, receiver) {
        const oldValue = target[key];
        let valueToStore = newValue;

        if (newValue !== null && typeof newValue === "object" && newValue.__dewRaw) {
          valueToStore = newValue.__dewRaw;
        }

        const result = Reflect.set(target, key, valueToStore, receiver);
        if (!Object.is(oldValue, valueToStore)) onChange();
        return result;
      },

      deleteProperty(target, key) {
        const result = Reflect.deleteProperty(target, key);
        onChange();
        return result;
      },
    });

    reactiveCache.set(value, proxy);
    return proxy;
  }

  /* --------------------------------- dom --------------------------------- */

  function classString(value) {
    if (!value && value !== 0) return "";

    if (Array.isArray(value)) {
      return value.map(classString).filter(Boolean).join(" ");
    }

    if (typeof value === "object") {
      return Object.keys(value)
        .filter((key) => value[key])
        .join(" ");
    }

    return String(value);
  }

  function setEvent(el, eventName, handler) {
    if (!el.__dewEvents) el.__dewEvents = new Map();
    const events = el.__dewEvents;
    const existing = events.get(eventName);

    if (DELEGATED_EVENTS.has(eventName)) {
      if (typeof handler === "function") {
        if (existing) {
          existing.handler = handler;
        } else {
          events.set(eventName, { handler, delegated: true });
        }
      } else if (existing) {
        events.delete(eventName);
      }
      return;
    }

    if (existing) {
      if (typeof handler === "function") {
        // The listener stays stable across renders; only the closure changes.
        existing.handler = handler;
        return;
      }

      el.removeEventListener(eventName, existing.invoker);
      events.delete(eventName);
      return;
    }

    if (typeof handler === "function") {
      const record = {
        handler,
        invoker(event) {
          if (eventName === "submit") event.preventDefault();
          return record.handler(event);
        },
      };

      events.set(eventName, record);
      el.addEventListener(eventName, record.invoker);
    }
  }

  function setProp(el, key, value) {
    if (key === "key" || key === "children") return;

    if (key.length > 2 && key.slice(0, 2) === "on") {
      setEvent(el, key.slice(2).toLowerCase(), typeof value === "function" ? value : null);
      return;
    }

    if (key === "class" || key === "className") {
      el.className = classString(value);
      return;
    }

    if (key === "style") {
      if (typeof value === "string") {
        el.style.cssText = value;
      } else if (value && typeof value === "object") {
        Object.assign(el.style, value);
      }
      return;
    }

    if (key === "value") {
      const next = value == null ? "" : String(value);
      if (el.value !== next) el.value = next;
      return;
    }

    if (key === "checked") {
      el.checked = Boolean(value);
      return;
    }

    if (key === "selected") {
      el.selected = Boolean(value);
      return;
    }

    if (key === "htmlFor") {
      el.htmlFor = value == null ? "" : String(value);
      return;
    }

    if (typeof value === "boolean") {
      if (key in el) {
        try {
          el[key] = value;
        } catch (_) {
          /* Some properties are read-only; attributes still work. */
        }
      }
      if (value) el.setAttribute(key, "");
      else el.removeAttribute(key);
      return;
    }

    if (value === null || value === undefined || value === false) {
      el.removeAttribute(key);
      return;
    }

    el.setAttribute(key, String(value));
  }

  function invokeHandlerOnNode(node, handler, event) {
    const hadOwn = Object.prototype.hasOwnProperty.call(event, "currentTarget");
    const original = event.currentTarget;
    let shadowed = false;

    try {
      Object.defineProperty(event, "currentTarget", {
        configurable: true,
        value: node,
      });
      shadowed = true;
    } catch (_) {
      // Some exotic event objects cannot be shadowed; still call the handler.
    }

    try {
      return handler(event);
    } finally {
      if (shadowed) {
        if (hadOwn) {
          Object.defineProperty(event, "currentTarget", {
            configurable: true,
            value: original,
          });
        } else {
          delete event.currentTarget;
        }
      }
    }
  }

  function patchProps(el, oldProps, newProps) {
    const old = oldProps || {};
    const next = newProps || {};

    for (const key of Object.keys(old)) {
      if (key === "key") continue;
      if (!(key in next)) setProp(el, key, null);
    }

    for (const key of Object.keys(next)) {
      if (key === "key") continue;
      if (!Object.is(old[key], next[key])) setProp(el, key, next[key]);
    }

    // Form controls can change in the DOM before the next render. Always
    // reconcile their current value; setProp avoids touching an unchanged
    // value, which preserves the caret while typing.
    if (Object.prototype.hasOwnProperty.call(next, "value")) {
      setProp(el, "value", next.value);
    }
    if (Object.prototype.hasOwnProperty.call(next, "checked")) {
      setProp(el, "checked", next.checked);
    }
  }

  function createDom(vnode) {
    if (vnode.type === "#text") {
      vnode.el = document.createTextNode(vnode.value == null ? "" : String(vnode.value));
      return vnode.el;
    }

    const el = document.createElement(vnode.type);
    vnode.el = el;

    for (const child of vnode.children) {
      el.appendChild(createDom(child));
    }

    patchProps(el, {}, vnode.props);
    return el;
  }

  function patch(oldVNode, newVNode, parent) {
    if (!oldVNode) {
      const el = createDom(newVNode);
      parent.appendChild(el);
      newVNode.el = el;
      return;
    }

    if (!newVNode) {
      if (oldVNode.el && oldVNode.el.parentNode === parent) {
        parent.removeChild(oldVNode.el);
      }
      return;
    }

    if (oldVNode.type !== newVNode.type) {
      const newEl = createDom(newVNode);
      if (oldVNode.el && oldVNode.el.parentNode === parent) {
        parent.replaceChild(newEl, oldVNode.el);
      } else {
        parent.appendChild(newEl);
      }
      newVNode.el = newEl;
      return;
    }

    if (newVNode.type === "#text") {
      newVNode.el = oldVNode.el;
      if (oldVNode.value !== newVNode.value) {
        oldVNode.el.nodeValue = newVNode.value == null ? "" : String(newVNode.value);
      }
      return;
    }

    const el = oldVNode.el;
    newVNode.el = el;

    patchChildren(el, oldVNode.children, newVNode.children);
    patchProps(el, oldVNode.props, newVNode.props);
  }

  function sameKind(a, b) {
    return a && b && a.type === b.type && (a.key == null) === (b.key == null);
  }

  function patchChildren(parent, oldChildren, newChildren) {
    const oldList = oldChildren || [];
    const newList = newChildren || [];
    const oldKeyed = new Map();

    for (const child of oldList) {
      if (child && child.key != null) oldKeyed.set(child.key, child);
    }

    const reused = new Set();
    const newElements = [];

    for (let i = 0; i < newList.length; i++) {
      const nextChild = newList[i];
      let oldChild = null;

      if (nextChild.key != null && oldKeyed.has(nextChild.key)) {
        oldChild = oldKeyed.get(nextChild.key);
      } else if (i < oldList.length && sameKind(oldList[i], nextChild)) {
        oldChild = oldList[i];
      }

      if (oldChild) {
        patch(oldChild, nextChild, parent);
        reused.add(oldChild);
      } else {
        createDom(nextChild);
      }

      newElements.push(nextChild.el);
    }

    for (const oldChild of oldList) {
      if (!reused.has(oldChild) && oldChild.el && oldChild.el.parentNode === parent) {
        parent.removeChild(oldChild.el);
      }
    }

    for (let i = 0; i < newElements.length; i++) {
      const element = newElements[i];
      if (!element) continue;
      const reference = parent.childNodes[i] || null;
      if (element !== reference) parent.insertBefore(element, reference);
    }
  }

  /* --------------------------------- app --------------------------------- */

  function createApp(render) {
    let container = null;
    let oldChildren = [];
    let queued = false;
    let delegationAttached = false;

    function delegatedDispatch(event) {
      const type = event.type;
      let node = event.target;

      while (node && node !== container) {
        const record = node.__dewEvents && node.__dewEvents.get(type);

        if (record && typeof record.handler === "function") {
          if (type === "submit") event.preventDefault();
          invokeHandlerOnNode(node, record.handler, event);
          if (event.cancelBubble) break;
        }

        node = node.parentNode;
      }
    }

    function attachDelegation(root) {
      if (delegationAttached) return;
      for (const type of DELEGATED_EVENTS) {
        root.addEventListener(type, delegatedDispatch);
      }
      delegationAttached = true;
    }

    function flush() {
      queued = false;
      if (!container) return;

      const nextChildren = flatten([render()]);
      patchChildren(container, oldChildren, nextChildren);
      oldChildren = nextChildren;
    }

    function schedule() {
      if (queued) return;
      queued = true;
      queueMicrotask(flush);
    }

    return {
      state(initialState) {
        return reactive(initialState, schedule);
      },

      mount(target) {
        container = typeof target === "string" ? document.querySelector(target) : target;
        if (!container) {
          throw new Error('Kalm could not find the mount element "' + target + '".');
        }
        attachDelegation(container);
        flush();
        return container;
      },

      refresh: flush,
    };
  }

  return {
    h,
    each,
    when,
    create: createApp,
    reactive,
    flatten,
  };
}
