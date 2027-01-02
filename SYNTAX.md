# Kalm syntax guide

Kalm files use the `.kalm` extension. One file describes a complete browser app:

1. the page title,
2. reactive state,
3. CSS,
4. the view,
5. behavior functions.

Indentation creates blocks. There are no required braces, semicolons, or JSX.

## Small example

```kalm
app "Hello Kalm"

state
  count = 0

style
  body
    font-family: system-ui, sans-serif
    background: #0b1020
    color: white
  button
    font: inherit
    border: 0
    border-radius: 12px
    padding: 10px 16px
    background: #7cf5ff

view
  main.card
    h1 "Count: {count}"
    button "+1" @click count += 1
    button "Reset" @click reset()

fn reset
  count = 0
```

## Comments

```kalm
# This is a comment.
// This is also a comment.
```

A `#` followed by whitespace (or alone on a line) starts a comment, while `#id`
is an ID selector. Comments occupy their own line; trailing comments after code
are not supported. Inside a `style` block, CSS `/* … */` comments are passed
through to the generated stylesheet.

## App title

```kalm
app "My App"
```

`title "My App"` is an alias.

## State

```kalm
state
  name = "Ada"
  count = 0
  active = true
  tags = ["fast", "simple"]
  user = { name: "Ada", admin: false }
```

State is reactive. Assignments such as `count += 1`, `tasks.push(task)`, and
`tasks = kept` schedule a browser update. Updates in the same event are batched.

## Styles

Style blocks are indentation-based CSS:

```kalm
style
  .card
    padding: 24px
    border-radius: 20px
    background: white

  .card:hover
    transform: translateY(-2px)

  @media (max-width: 700px)
    .card
      padding: 16px
```

Kalm emits ordinary CSS. Declarations are passed through, so modern CSS features
such as nesting, custom properties, grid, and clamp work in modern browsers.

## View elements

Elements start with a tag, `.class`, `#id`, or a combination:

```kalm
view
  div
    p "Plain div"
  .card
    h1.title "Hello"
  button.primary#save "Save"
```

If no tag is written, `div` is used.

### Text and interpolation

Quoted text becomes a text node. Single braces evaluate expressions:

```kalm
p "Hello, {user.name}!"
p "Next: {count + 1}"
```

Single- and double-quoted strings are supported.

### Attributes

```kalm
input type="email" placeholder="you@example.com"
a href="https://example.com" "Link"
button disabled "Locked"
div data-id={user.id}
```

Attribute values can be:

- quoted strings,
- bare numbers, identifiers, or member expressions,
- `{ expression }` for expressions containing spaces,
- bare boolean attributes such as `disabled`.

### Two-way binding

Use `bind` for form controls:

```kalm
input bind=draft placeholder="Draft"
input type="checkbox" bind=task.done
select bind=filter
  option value="all" "All"
  option value="active" "Active"
```

Text-like inputs update on `input`; checkboxes and selects update on `change`.

### Events

Events use `@event` at the end of an element line:

```kalm
button "Add" @click addTask()
input bind=draft @keydown maybeSubmit(event)
form @submit save()
```

The event object is available as `event`. Inline actions may contain multiple
semicolon-separated statements:

```kalm
button "Go" @click count += 1; draft = ""
```

For longer logic, call a function.

## Conditionals

```kalm
if count > 10
  p.big "That is a lot."
else if count > 0
  p "Keep going."
else
  p "Start clicking."
```

Inside a view, conditionals render or remove their indented elements.

## Loops

```kalm
ul
  for task in tasks
    li key=task.id "{task.title}"
```

An optional second name is the index:

```kalm
for task, index in tasks
  li key=task.id "{index + 1}. {task.title}"
```

Use `key` on the root element of a loop item for stable list updates.

## Functions

```kalm
fn add(a, b)
  let total = a + b
  return total
```

Parameters may use commas or spaces:

```kalm
fn add a b
  return a + b
```

Functions support:

- `let name = expression`
- assignment: `=`, `+=`, `-=`, `*=`, `/=`, `%=`
- `if / else if / else`
- `while condition`
- `for item in list`
- `for item, index in list`
- `return`, `break`, and `continue`
- arrays, objects, method calls, and browser globals such as `Math`, `parseFloat`,
  `event`, `document`, and `window`.

## Fast numeric functions

Prefix a pure numeric function with `fast` to compile it to WebAssembly:

```kalm
fast fn fib(n)
  if n < 2
    return n
  return fib(n - 1) + fib(n - 2)
```

The generated HTML embeds the WASM module and exposes a normal JavaScript wrapper,
so UI code and event handlers can call `fib(n)` like any other function. If a
browser/CSP blocks WebAssembly compilation, Kalm automatically uses the generated
JavaScript fallback.

The current fast subset supports:

- numeric parameters and `let` locals,
- arithmetic `+ - * /`,
- comparisons,
- `if / else`,
- `while`,
- `return`,
- calls to other `fast fn` functions.

Fast functions that use string values — string parameters (for example
`fast fn greet(name: string) -> string`), string literals, or simple string
operations such as `"Hi " + name` — are accepted by the parser but are
executed through the JavaScript fallback, because the WebAssembly MVP
backend has no string support.

It does **not** yet support arrays, objects, DOM access, state access,
or `for...of` inside a fast function. Keep those in ordinary Kalm functions.

## Type annotations

Variables, function parameters, and return values can carry a type
annotation. The supported types are `number`, `string`, and `boolean`.

```kalm
state
  count: number = 0

fn describe(text: string) -> string
  return text

fn add a b
  let total: number = a + b
```

Annotations are accepted in three places:

- State declarations and `let` statements: `name: type = value`.
- Function parameter lists: `fn f(x: number, y: string)`.
- Function headers: `fn f() -> number`.

Literal values are checked against the declared type, so
`let x: number = "a"` or `state count: string = 0` are rejected.

## Standard library

Kalm provides a small set of global functions for common numeric and string
operations:

- `abs(x)`, `min(...)`, `max(...)` — variadic numeric helpers.
- `clamp(x, min, max)` — constrains a value into a range.
- `round(x)`, `floor(x)`, `ceil(x)` — numeric rounding.
- `len(value)` — length of a string or array.
- `join(list, sep)` — joins array items; `sep` defaults to `,`.
- `upper(s)`, `lower(s)`, `trim(s)` — string case and whitespace helpers.

```kalm
view
  p "Max: {max(1, 5)}"
  p "Joined: {join([1, 2], \"-\")}"
```

These names are globals; local variables and function names can still shadow
them.

## Imports

A top-level `import "file.kalm"` line loads another `.kalm` file, relative to
the importing file. The imported file is parsed (its own imports are loaded
recursively) and its state, view, style, and function declarations are merged
into the importing program.

```kalm
import "helper.kalm"

view
  p "Value: {answer}"
```

`helper.kalm`:

```kalm
state
  answer = 42
```

Duplicate state or function names across files are rejected.

## Expressions

Kalm supports:

- arithmetic: `+ - * / %`
- comparison: `== != < > <= >=`
- logical: `and or not`, plus `&& || !`
- ternary: `show ? "Yes" : "No"`
- member access: `user.name`, `items[0]`
- calls: `add(1, 2)`
- arrays and objects: `[1, 2]`, `{ done: false }`

`==` compiles to JavaScript's strict `===`.

## Current limits

Kalm 0.1 is a prototype. It does not yet have:

- WASM support outside the pure numeric `fast fn` subset.

Static types (`number`, `string`, `boolean`) are supported for state,
`let`, parameters, and return values. Generated JavaScript also carries a
`sourceMappingURL` data URI, and a formatter is available as
`format(source)` (see `src/format.js`).

The generated output is plain HTML, CSS, and JavaScript, so it can be deployed to
any static host.
