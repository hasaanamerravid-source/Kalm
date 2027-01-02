import { KalmError } from "./errors.js";

const F64 = 0x7c;
const I32 = 0x7f;

const OP = {
  UNREACHABLE: 0x00,
  NOP: 0x01,
  BLOCK: 0x02,
  LOOP: 0x03,
  IF: 0x04,
  ELSE: 0x05,
  END: 0x0b,
  BR: 0x0c,
  BR_IF: 0x0d,
  RETURN: 0x0f,
  CALL: 0x10,
  DROP: 0x1a,
  LOCAL_GET: 0x20,
  LOCAL_SET: 0x21,
  LOCAL_TEE: 0x22,
  I32_CONST: 0x41,
  I32_EQZ: 0x45,
  F64_CONST: 0x44,
  F64_EQ: 0x61,
  F64_NE: 0x62,
  F64_LT: 0x63,
  F64_GT: 0x64,
  F64_LE: 0x65,
  F64_GE: 0x66,
  F64_NEG: 0x9a,
  F64_CONVERT_I32_S: 0xb7,
  F64_ADD: 0xa0,
  F64_SUB: 0xa1,
  F64_MUL: 0xa2,
  F64_DIV: 0xa3,
};

function uleb(value) {
  let n = Math.max(0, Math.floor(value));
  const bytes = [];

  do {
    let byte = n & 0x7f;
    n = Math.floor(n / 128);
    if (n !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (n !== 0);

  return bytes;
}

function stringBytes(value) {
  const bytes = new TextEncoder().encode(String(value));
  return [...uleb(bytes.length), ...bytes];
}

function f64Constant(value) {
  const buffer = new ArrayBuffer(8);
  new DataView(buffer).setFloat64(0, Number(value), true);
  return [OP.F64_CONST, ...new Uint8Array(buffer)];
}

class WasmFunctionCompiler {
  constructor(fn, functionIndex) {
    this.fn = fn;
    this.functionIndex = functionIndex;
    this.paramCount = fn.params.length;
    this.extraLocalCount = 0;
    this.scopes = [new Map()];

    fn.params.forEach((name, index) => this.scopes[0].set(name, index));

    this.controls = [];
    this.code = [];
  }

  error(message, node) {
    throw new KalmError(
      `${message} The "fast fn" subset supports numeric variables, arithmetic, comparisons, if/else, while, return, and calls to other fast functions.`,
      node?.line ?? this.fn.line
    );
  }

  emit(...bytes) {
    this.code.push(...bytes);
  }

  pushScope() {
    this.scopes.push(new Map());
  }

  popScope() {
    this.scopes.pop();
  }

  resolveLocal(name) {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (this.scopes[i].has(name)) return this.scopes[i].get(name);
    }
    return null;
  }

  declareLocal(name, node) {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope.has(name)) {
      this.error(`Local "${name}" is already declared in this block.`, node);
    }
    const index = this.paramCount + this.extraLocalCount;
    this.extraLocalCount += 1;
    scope.set(name, index);
    return index;
  }

  findLastControl(kind) {
    for (let i = this.controls.length - 1; i >= 0; i--) {
      if (this.controls[i] === kind) return i;
    }
    return -1;
  }

  compileExpression(node) {
    switch (node.type) {
      case "number":
        this.emit(...f64Constant(node.value.replace(/_/g, "")));
        return "f64";

      case "boolean":
        this.emit(OP.I32_CONST, ...uleb(node.value ? 1 : 0));
        return "i32";

      case "null":
        this.emit(...f64Constant(0));
        return "f64";

      case "identifier": {
        const index = this.resolveLocal(node.value);
        if (index == null) {
          this.error(`Fast function cannot access "${node.value}" because it is not a parameter or local.`, node);
        }
        this.emit(OP.LOCAL_GET, ...uleb(index));
        return "f64";
      }

      case "unary": {
        if (node.operator === "-" || node.operator === "+") {
          // Unary minus/plus operate on f64 values, so coerce boolean
          // operands (e.g. from comparisons) before negating.
          this.compileNumeric(node.argument);
          if (node.operator === "-") this.emit(OP.F64_NEG);
          return "f64";
        }

        if (node.operator === "!" || node.operator === "not") {
          this.compileCondition(node.argument);
          this.emit(OP.I32_EQZ);
          return "i32";
        }

        this.error(`Unsupported unary operator "${node.operator}".`, node);
        break;
      }

      case "binary": {
        const comparison = {
          "==": OP.F64_EQ,
          "!=": OP.F64_NE,
          "<": OP.F64_LT,
          ">": OP.F64_GT,
          "<=": OP.F64_LE,
          ">=": OP.F64_GE,
        }[node.operator];

        if (comparison != null) {
          this.compileNumeric(node.left);
          this.compileNumeric(node.right);
          this.emit(comparison);
          return "i32";
        }

        const arithmetic = {
          "+": OP.F64_ADD,
          "-": OP.F64_SUB,
          "*": OP.F64_MUL,
          "/": OP.F64_DIV,
        }[node.operator];

        if (arithmetic != null) {
          this.compileNumeric(node.left);
          this.compileNumeric(node.right);
          this.emit(arithmetic);
          return "f64";
        }

        this.error(`Fast functions do not support operator "${node.operator}" yet.`, node);
        break;
      }

      case "call": {
        if (node.callee.type !== "identifier") {
          this.error("Fast function calls must use a plain function name.", node);
        }

        const target = this.functionIndices?.get(node.callee.value);
        if (target == null) {
          this.error(`Fast function can only call another fast function; "${node.callee.value}" is not fast.`, node);
        }

        if (node.args.length !== this.fastFunctions[target].params.length) {
          this.error(`Wrong number of arguments for fast function "${node.callee.value}".`, node);
        }

        for (const argument of node.args) this.compileNumeric(argument);
        this.emit(OP.CALL, ...uleb(target));
        return "f64";
      }

      case "ternary": {
        this.compileCondition(node.test);
        this.emit(OP.IF, F64);
        this.compileNumeric(node.consequent);
        this.emit(OP.ELSE);
        this.compileNumeric(node.alternate);
        this.emit(OP.END);
        return "f64";
      }

      default:
        this.error(`Fast functions do not support expression type "${node.type}".`, node);
    }
  }

  compileNumeric(node) {
    const type = this.compileExpression(node);
    if (type === "i32") {
      // Coerce a boolean/integer value to the f64 used by this prototype.
      this.emit(OP.F64_CONVERT_I32_S);
    }
  }

  compileCondition(node) {
    const type = this.compileExpression(node);
    if (type === "f64") {
      this.emit(...f64Constant(0));
      this.emit(OP.F64_NE);
    }
  }

  compileStatement(statement) {
    switch (statement.type) {
      case "let": {
        const index = this.declareLocal(statement.name, statement);
        this.compileNumeric(statement.value);
        this.emit(OP.LOCAL_SET, ...uleb(index));
        return;
      }

      case "assign": {
        if (statement.target && statement.target.type !== "identifier") {
          this.error("Fast functions can only assign to local variables.", statement);
        }

        const name = statement.target.value;
        const index = this.resolveLocal(name);
        if (index == null) this.error(`Unknown local variable "${name}".`, statement);

        if (statement.op !== "=") {
          // Desugar +=, -=, *=, /= into target = target op value.
          const operator = statement.op[0];
          this.emit(OP.LOCAL_GET, ...uleb(index));
          this.compileNumeric(statement.value);
          const opcode = {
            "+": OP.F64_ADD,
            "-": OP.F64_SUB,
            "*": OP.F64_MUL,
            "/": OP.F64_DIV,
          }[operator];
          if (!opcode) this.error(`Unsupported assignment operator "${statement.op}".`, statement);
          this.emit(opcode);
          this.emit(OP.LOCAL_SET, ...uleb(index));
          return;
        }

        this.compileNumeric(statement.value);
        this.emit(OP.LOCAL_SET, ...uleb(index));
        return;
      }

      case "expression": {
        const type = this.compileExpression(statement.expression);
        this.emit(OP.DROP);
        return;
      }

      case "return": {
        if (statement.argument) this.compileNumeric(statement.argument);
        else this.emit(...f64Constant(0));
        this.emit(OP.RETURN);
        return;
      }

      case "break": {
        const loopIndex = this.findLastControl("loop");
        if (loopIndex === -1) this.error("break can only be used inside a while loop.", statement);
        const blockIndex = loopIndex - 1;
        if (this.controls[blockIndex] !== "block") {
          this.error("break is not correctly nested inside a while block.", statement);
        }
        const depth = this.controls.length - 1 - blockIndex;
        this.emit(OP.BR, ...uleb(depth));
        return;
      }

      case "continue": {
        const loopIndex = this.findLastControl("loop");
        if (loopIndex === -1) this.error("continue can only be used inside a while loop.", statement);
        const depth = this.controls.length - 1 - loopIndex;
        this.emit(OP.BR, ...uleb(depth));
        return;
      }

      case "if": {
        this.compileCondition(statement.condition);
        this.emit(OP.IF, 0x40);
        this.controls.push("if");
        this.pushScope();
        for (const child of statement.consequent) this.compileStatement(child);
        this.popScope();

        if (statement.alternate && statement.alternate.length) {
          this.emit(OP.ELSE);
          this.pushScope();
          for (const child of statement.alternate) this.compileStatement(child);
          this.popScope();
        }

        this.emit(OP.END);
        this.controls.pop();
        return;
      }

      case "while": {
        // block $exit
        //   loop $repeat
        //     condition
        //     i32.eqz
        //     br_if $exit (depth 1)
        //     body
        //     br $repeat (depth 0)
        //   end
        // end
        this.emit(OP.BLOCK, 0x40);
        this.controls.push("block");
        this.emit(OP.LOOP, 0x40);
        this.controls.push("loop");

        this.compileCondition(statement.condition);
        this.emit(OP.I32_EQZ);
        this.emit(OP.BR_IF, 1);

        this.pushScope();
        for (const child of statement.body) this.compileStatement(child);
        this.popScope();

        this.emit(OP.BR, 0);
        this.emit(OP.END); // loop
        this.controls.pop();
        this.emit(OP.END); // block
        this.controls.pop();
        return;
      }

      default:
        this.error(`Fast functions do not support statement type "${statement.type}".`, statement);
    }
  }

  compile(functionIndices, fastFunctions) {
    this.functionIndices = functionIndices;
    this.fastFunctions = fastFunctions;

    for (const statement of this.fn.body) this.compileStatement(statement);

    // Function result is f64. This is unreachable after a complete return but
    // keeps validation simple for branches that fall through.
    this.emit(...f64Constant(0));
    this.emit(OP.END);

    const localGroup = this.extraLocalCount
      ? [1, ...uleb(this.extraLocalCount), F64]
      : [0];

    return [...localGroup, ...this.code];
  }
}

function section(id, payload) {
  return [id, ...uleb(payload.length), ...payload];
}

export function generateWasm(fastFunctions) {
  if (!fastFunctions.length) return new Uint8Array();

  const functionIndices = new Map(fastFunctions.map((fn, index) => [fn.name, index]));
  const bodies = fastFunctions.map((fn, index) => {
    const compiler = new WasmFunctionCompiler(fn, index);
    return compiler.compile(functionIndices, fastFunctions);
  });

  const typePayload = [fastFunctions.length];
  for (const fn of fastFunctions) {
    typePayload.push(0x60);
    typePayload.push(...uleb(fn.params.length));
    for (let i = 0; i < fn.params.length; i++) typePayload.push(F64);
    typePayload.push(1, F64);
  }

  const functionPayload = [fastFunctions.length];
  for (let i = 0; i < fastFunctions.length; i++) functionPayload.push(...uleb(i));

  const exportPayload = [fastFunctions.length];
  fastFunctions.forEach((fn, index) => {
    exportPayload.push(...stringBytes(fn.name));
    exportPayload.push(0x00); // function export
    exportPayload.push(...uleb(index));
  });

  const codePayload = [bodies.length];
  for (const body of bodies) {
    codePayload.push(...uleb(body.length), ...body);
  }

  const bytes = [
    0x00, 0x61, 0x73, 0x6d, // \0asm
    0x01, 0x00, 0x00, 0x00, // version 1
    ...section(1, typePayload),
    ...section(3, functionPayload),
    ...section(7, exportPayload),
    ...section(10, codePayload),
  ];

  return new Uint8Array(bytes);
}

// A fast function can only run in WebAssembly when it never touches
// string values: the MVP wasm backend has no string support. Fast
// functions that use strings (string parameters, string literals, or
// string-typed lets/returns) are executed through their JavaScript
// fallback instead.

function containsStringNode(value, seen) {
  if (Array.isArray(value)) {
    return value.some((item) => containsStringNode(item, seen));
  }
  if (value && typeof value === "object") {
    if (seen.has(value)) return false;
    seen.add(value);
    if (value.type === "string") return true;
    return Object.values(value).some((item) => containsStringNode(item, seen));
  }
  return false;
}

export function usesStringValues(fn) {
  if (Array.isArray(fn.paramTypes)) {
    for (const param of fn.paramTypes) {
      if (param.type === "string") return true;
    }
  }
  if (fn.returnType === "string") return true;
  return containsStringNode(fn.body, new Set());
}

export function getWasmFunctions(fastFunctions) {
  return fastFunctions.filter((fn) => !usesStringValues(fn));
}
