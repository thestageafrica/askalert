var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/external.js
var external_exports = {};
__export(external_exports, {
  BRAND: () => BRAND,
  DIRTY: () => DIRTY,
  EMPTY_PATH: () => EMPTY_PATH,
  INVALID: () => INVALID,
  NEVER: () => NEVER,
  OK: () => OK,
  ParseStatus: () => ParseStatus,
  Schema: () => ZodType,
  ZodAny: () => ZodAny,
  ZodArray: () => ZodArray,
  ZodBigInt: () => ZodBigInt,
  ZodBoolean: () => ZodBoolean,
  ZodBranded: () => ZodBranded,
  ZodCatch: () => ZodCatch,
  ZodDate: () => ZodDate,
  ZodDefault: () => ZodDefault,
  ZodDiscriminatedUnion: () => ZodDiscriminatedUnion,
  ZodEffects: () => ZodEffects,
  ZodEnum: () => ZodEnum,
  ZodError: () => ZodError,
  ZodFirstPartyTypeKind: () => ZodFirstPartyTypeKind,
  ZodFunction: () => ZodFunction,
  ZodIntersection: () => ZodIntersection,
  ZodIssueCode: () => ZodIssueCode,
  ZodLazy: () => ZodLazy,
  ZodLiteral: () => ZodLiteral,
  ZodMap: () => ZodMap,
  ZodNaN: () => ZodNaN,
  ZodNativeEnum: () => ZodNativeEnum,
  ZodNever: () => ZodNever,
  ZodNull: () => ZodNull,
  ZodNullable: () => ZodNullable,
  ZodNumber: () => ZodNumber,
  ZodObject: () => ZodObject,
  ZodOptional: () => ZodOptional,
  ZodParsedType: () => ZodParsedType,
  ZodPipeline: () => ZodPipeline,
  ZodPromise: () => ZodPromise,
  ZodReadonly: () => ZodReadonly,
  ZodRecord: () => ZodRecord,
  ZodSchema: () => ZodType,
  ZodSet: () => ZodSet,
  ZodString: () => ZodString,
  ZodSymbol: () => ZodSymbol,
  ZodTransformer: () => ZodEffects,
  ZodTuple: () => ZodTuple,
  ZodType: () => ZodType,
  ZodUndefined: () => ZodUndefined,
  ZodUnion: () => ZodUnion,
  ZodUnknown: () => ZodUnknown,
  ZodVoid: () => ZodVoid,
  addIssueToContext: () => addIssueToContext,
  any: () => anyType,
  array: () => arrayType,
  bigint: () => bigIntType,
  boolean: () => booleanType,
  coerce: () => coerce,
  custom: () => custom,
  date: () => dateType,
  datetimeRegex: () => datetimeRegex,
  defaultErrorMap: () => en_default,
  discriminatedUnion: () => discriminatedUnionType,
  effect: () => effectsType,
  enum: () => enumType,
  function: () => functionType,
  getErrorMap: () => getErrorMap,
  getParsedType: () => getParsedType,
  instanceof: () => instanceOfType,
  intersection: () => intersectionType,
  isAborted: () => isAborted,
  isAsync: () => isAsync,
  isDirty: () => isDirty,
  isValid: () => isValid,
  late: () => late,
  lazy: () => lazyType,
  literal: () => literalType,
  makeIssue: () => makeIssue,
  map: () => mapType,
  nan: () => nanType,
  nativeEnum: () => nativeEnumType,
  never: () => neverType,
  null: () => nullType,
  nullable: () => nullableType,
  number: () => numberType,
  object: () => objectType,
  objectUtil: () => objectUtil,
  oboolean: () => oboolean,
  onumber: () => onumber,
  optional: () => optionalType,
  ostring: () => ostring,
  pipeline: () => pipelineType,
  preprocess: () => preprocessType,
  promise: () => promiseType,
  quotelessJson: () => quotelessJson,
  record: () => recordType,
  set: () => setType,
  setErrorMap: () => setErrorMap,
  strictObject: () => strictObjectType,
  string: () => stringType,
  symbol: () => symbolType,
  transformer: () => effectsType,
  tuple: () => tupleType,
  undefined: () => undefinedType,
  union: () => unionType,
  unknown: () => unknownType,
  util: () => util,
  void: () => voidType
});

// node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/helpers/util.js
var util;
(function(util2) {
  util2.assertEqual = (_) => {
  };
  function assertIs(_arg) {
  }
  util2.assertIs = assertIs;
  function assertNever(_x) {
    throw new Error();
  }
  util2.assertNever = assertNever;
  util2.arrayToEnum = (items) => {
    const obj = {};
    for (const item of items) {
      obj[item] = item;
    }
    return obj;
  };
  util2.getValidEnumValues = (obj) => {
    const validKeys = util2.objectKeys(obj).filter((k) => typeof obj[obj[k]] !== "number");
    const filtered = {};
    for (const k of validKeys) {
      filtered[k] = obj[k];
    }
    return util2.objectValues(filtered);
  };
  util2.objectValues = (obj) => {
    return util2.objectKeys(obj).map(function(e) {
      return obj[e];
    });
  };
  util2.objectKeys = typeof Object.keys === "function" ? (obj) => Object.keys(obj) : (object) => {
    const keys = [];
    for (const key in object) {
      if (Object.prototype.hasOwnProperty.call(object, key)) {
        keys.push(key);
      }
    }
    return keys;
  };
  util2.find = (arr, checker) => {
    for (const item of arr) {
      if (checker(item))
        return item;
    }
    return void 0;
  };
  util2.isInteger = typeof Number.isInteger === "function" ? (val) => Number.isInteger(val) : (val) => typeof val === "number" && Number.isFinite(val) && Math.floor(val) === val;
  function joinValues(array, separator = " | ") {
    return array.map((val) => typeof val === "string" ? `'${val}'` : val).join(separator);
  }
  util2.joinValues = joinValues;
  util2.jsonStringifyReplacer = (_, value) => {
    if (typeof value === "bigint") {
      return value.toString();
    }
    return value;
  };
})(util || (util = {}));
var objectUtil;
(function(objectUtil2) {
  objectUtil2.mergeShapes = (first, second) => {
    return {
      ...first,
      ...second
      // second overwrites first
    };
  };
})(objectUtil || (objectUtil = {}));
var ZodParsedType = util.arrayToEnum([
  "string",
  "nan",
  "number",
  "integer",
  "float",
  "boolean",
  "date",
  "bigint",
  "symbol",
  "function",
  "undefined",
  "null",
  "array",
  "object",
  "unknown",
  "promise",
  "void",
  "never",
  "map",
  "set"
]);
var getParsedType = (data) => {
  const t = typeof data;
  switch (t) {
    case "undefined":
      return ZodParsedType.undefined;
    case "string":
      return ZodParsedType.string;
    case "number":
      return Number.isNaN(data) ? ZodParsedType.nan : ZodParsedType.number;
    case "boolean":
      return ZodParsedType.boolean;
    case "function":
      return ZodParsedType.function;
    case "bigint":
      return ZodParsedType.bigint;
    case "symbol":
      return ZodParsedType.symbol;
    case "object":
      if (Array.isArray(data)) {
        return ZodParsedType.array;
      }
      if (data === null) {
        return ZodParsedType.null;
      }
      if (data.then && typeof data.then === "function" && data.catch && typeof data.catch === "function") {
        return ZodParsedType.promise;
      }
      if (typeof Map !== "undefined" && data instanceof Map) {
        return ZodParsedType.map;
      }
      if (typeof Set !== "undefined" && data instanceof Set) {
        return ZodParsedType.set;
      }
      if (typeof Date !== "undefined" && data instanceof Date) {
        return ZodParsedType.date;
      }
      return ZodParsedType.object;
    default:
      return ZodParsedType.unknown;
  }
};

// node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/ZodError.js
var ZodIssueCode = util.arrayToEnum([
  "invalid_type",
  "invalid_literal",
  "custom",
  "invalid_union",
  "invalid_union_discriminator",
  "invalid_enum_value",
  "unrecognized_keys",
  "invalid_arguments",
  "invalid_return_type",
  "invalid_date",
  "invalid_string",
  "too_small",
  "too_big",
  "invalid_intersection_types",
  "not_multiple_of",
  "not_finite"
]);
var quotelessJson = (obj) => {
  const json = JSON.stringify(obj, null, 2);
  return json.replace(/"([^"]+)":/g, "$1:");
};
var ZodError = class _ZodError extends Error {
  get errors() {
    return this.issues;
  }
  constructor(issues) {
    super();
    this.issues = [];
    this.addIssue = (sub) => {
      this.issues = [...this.issues, sub];
    };
    this.addIssues = (subs = []) => {
      this.issues = [...this.issues, ...subs];
    };
    const actualProto = new.target.prototype;
    if (Object.setPrototypeOf) {
      Object.setPrototypeOf(this, actualProto);
    } else {
      this.__proto__ = actualProto;
    }
    this.name = "ZodError";
    this.issues = issues;
  }
  format(_mapper) {
    const mapper = _mapper || function(issue) {
      return issue.message;
    };
    const fieldErrors = { _errors: [] };
    const processError = (error) => {
      for (const issue of error.issues) {
        if (issue.code === "invalid_union") {
          issue.unionErrors.map(processError);
        } else if (issue.code === "invalid_return_type") {
          processError(issue.returnTypeError);
        } else if (issue.code === "invalid_arguments") {
          processError(issue.argumentsError);
        } else if (issue.path.length === 0) {
          fieldErrors._errors.push(mapper(issue));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < issue.path.length) {
            const el = issue.path[i];
            const terminal = i === issue.path.length - 1;
            if (!terminal) {
              curr[el] = curr[el] || { _errors: [] };
            } else {
              curr[el] = curr[el] || { _errors: [] };
              curr[el]._errors.push(mapper(issue));
            }
            curr = curr[el];
            i++;
          }
        }
      }
    };
    processError(this);
    return fieldErrors;
  }
  static assert(value) {
    if (!(value instanceof _ZodError)) {
      throw new Error(`Not a ZodError: ${value}`);
    }
  }
  toString() {
    return this.message;
  }
  get message() {
    return JSON.stringify(this.issues, util.jsonStringifyReplacer, 2);
  }
  get isEmpty() {
    return this.issues.length === 0;
  }
  flatten(mapper = (issue) => issue.message) {
    const fieldErrors = {};
    const formErrors = [];
    for (const sub of this.issues) {
      if (sub.path.length > 0) {
        const firstEl = sub.path[0];
        fieldErrors[firstEl] = fieldErrors[firstEl] || [];
        fieldErrors[firstEl].push(mapper(sub));
      } else {
        formErrors.push(mapper(sub));
      }
    }
    return { formErrors, fieldErrors };
  }
  get formErrors() {
    return this.flatten();
  }
};
ZodError.create = (issues) => {
  const error = new ZodError(issues);
  return error;
};

// node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/locales/en.js
var errorMap = (issue, _ctx) => {
  let message;
  switch (issue.code) {
    case ZodIssueCode.invalid_type:
      if (issue.received === ZodParsedType.undefined) {
        message = "Required";
      } else {
        message = `Expected ${issue.expected}, received ${issue.received}`;
      }
      break;
    case ZodIssueCode.invalid_literal:
      message = `Invalid literal value, expected ${JSON.stringify(issue.expected, util.jsonStringifyReplacer)}`;
      break;
    case ZodIssueCode.unrecognized_keys:
      message = `Unrecognized key(s) in object: ${util.joinValues(issue.keys, ", ")}`;
      break;
    case ZodIssueCode.invalid_union:
      message = `Invalid input`;
      break;
    case ZodIssueCode.invalid_union_discriminator:
      message = `Invalid discriminator value. Expected ${util.joinValues(issue.options)}`;
      break;
    case ZodIssueCode.invalid_enum_value:
      message = `Invalid enum value. Expected ${util.joinValues(issue.options)}, received '${issue.received}'`;
      break;
    case ZodIssueCode.invalid_arguments:
      message = `Invalid function arguments`;
      break;
    case ZodIssueCode.invalid_return_type:
      message = `Invalid function return type`;
      break;
    case ZodIssueCode.invalid_date:
      message = `Invalid date`;
      break;
    case ZodIssueCode.invalid_string:
      if (typeof issue.validation === "object") {
        if ("includes" in issue.validation) {
          message = `Invalid input: must include "${issue.validation.includes}"`;
          if (typeof issue.validation.position === "number") {
            message = `${message} at one or more positions greater than or equal to ${issue.validation.position}`;
          }
        } else if ("startsWith" in issue.validation) {
          message = `Invalid input: must start with "${issue.validation.startsWith}"`;
        } else if ("endsWith" in issue.validation) {
          message = `Invalid input: must end with "${issue.validation.endsWith}"`;
        } else {
          util.assertNever(issue.validation);
        }
      } else if (issue.validation !== "regex") {
        message = `Invalid ${issue.validation}`;
      } else {
        message = "Invalid";
      }
      break;
    case ZodIssueCode.too_small:
      if (issue.type === "array")
        message = `Array must contain ${issue.exact ? "exactly" : issue.inclusive ? `at least` : `more than`} ${issue.minimum} element(s)`;
      else if (issue.type === "string")
        message = `String must contain ${issue.exact ? "exactly" : issue.inclusive ? `at least` : `over`} ${issue.minimum} character(s)`;
      else if (issue.type === "number")
        message = `Number must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${issue.minimum}`;
      else if (issue.type === "bigint")
        message = `Number must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${issue.minimum}`;
      else if (issue.type === "date")
        message = `Date must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${new Date(Number(issue.minimum))}`;
      else
        message = "Invalid input";
      break;
    case ZodIssueCode.too_big:
      if (issue.type === "array")
        message = `Array must contain ${issue.exact ? `exactly` : issue.inclusive ? `at most` : `less than`} ${issue.maximum} element(s)`;
      else if (issue.type === "string")
        message = `String must contain ${issue.exact ? `exactly` : issue.inclusive ? `at most` : `under`} ${issue.maximum} character(s)`;
      else if (issue.type === "number")
        message = `Number must be ${issue.exact ? `exactly` : issue.inclusive ? `less than or equal to` : `less than`} ${issue.maximum}`;
      else if (issue.type === "bigint")
        message = `BigInt must be ${issue.exact ? `exactly` : issue.inclusive ? `less than or equal to` : `less than`} ${issue.maximum}`;
      else if (issue.type === "date")
        message = `Date must be ${issue.exact ? `exactly` : issue.inclusive ? `smaller than or equal to` : `smaller than`} ${new Date(Number(issue.maximum))}`;
      else
        message = "Invalid input";
      break;
    case ZodIssueCode.custom:
      message = `Invalid input`;
      break;
    case ZodIssueCode.invalid_intersection_types:
      message = `Intersection results could not be merged`;
      break;
    case ZodIssueCode.not_multiple_of:
      message = `Number must be a multiple of ${issue.multipleOf}`;
      break;
    case ZodIssueCode.not_finite:
      message = "Number must be finite";
      break;
    default:
      message = _ctx.defaultError;
      util.assertNever(issue);
  }
  return { message };
};
var en_default = errorMap;

// node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/errors.js
var overrideErrorMap = en_default;
function setErrorMap(map) {
  overrideErrorMap = map;
}
function getErrorMap() {
  return overrideErrorMap;
}

// node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/helpers/parseUtil.js
var makeIssue = (params) => {
  const { data, path, errorMaps, issueData } = params;
  const fullPath = [...path, ...issueData.path || []];
  const fullIssue = {
    ...issueData,
    path: fullPath
  };
  if (issueData.message !== void 0) {
    return {
      ...issueData,
      path: fullPath,
      message: issueData.message
    };
  }
  let errorMessage = "";
  const maps = errorMaps.filter((m) => !!m).slice().reverse();
  for (const map of maps) {
    errorMessage = map(fullIssue, { data, defaultError: errorMessage }).message;
  }
  return {
    ...issueData,
    path: fullPath,
    message: errorMessage
  };
};
var EMPTY_PATH = [];
function addIssueToContext(ctx, issueData) {
  const overrideMap = getErrorMap();
  const issue = makeIssue({
    issueData,
    data: ctx.data,
    path: ctx.path,
    errorMaps: [
      ctx.common.contextualErrorMap,
      // contextual error map is first priority
      ctx.schemaErrorMap,
      // then schema-bound map if available
      overrideMap,
      // then global override map
      overrideMap === en_default ? void 0 : en_default
      // then global default map
    ].filter((x) => !!x)
  });
  ctx.common.issues.push(issue);
}
var ParseStatus = class _ParseStatus {
  constructor() {
    this.value = "valid";
  }
  dirty() {
    if (this.value === "valid")
      this.value = "dirty";
  }
  abort() {
    if (this.value !== "aborted")
      this.value = "aborted";
  }
  static mergeArray(status, results) {
    const arrayValue = [];
    for (const s of results) {
      if (s.status === "aborted")
        return INVALID;
      if (s.status === "dirty")
        status.dirty();
      arrayValue.push(s.value);
    }
    return { status: status.value, value: arrayValue };
  }
  static async mergeObjectAsync(status, pairs) {
    const syncPairs = [];
    for (const pair of pairs) {
      const key = await pair.key;
      const value = await pair.value;
      syncPairs.push({
        key,
        value
      });
    }
    return _ParseStatus.mergeObjectSync(status, syncPairs);
  }
  static mergeObjectSync(status, pairs) {
    const finalObject = {};
    for (const pair of pairs) {
      const { key, value } = pair;
      if (key.status === "aborted")
        return INVALID;
      if (value.status === "aborted")
        return INVALID;
      if (key.status === "dirty")
        status.dirty();
      if (value.status === "dirty")
        status.dirty();
      if (key.value !== "__proto__" && (typeof value.value !== "undefined" || pair.alwaysSet)) {
        finalObject[key.value] = value.value;
      }
    }
    return { status: status.value, value: finalObject };
  }
};
var INVALID = Object.freeze({
  status: "aborted"
});
var DIRTY = (value) => ({ status: "dirty", value });
var OK = (value) => ({ status: "valid", value });
var isAborted = (x) => x.status === "aborted";
var isDirty = (x) => x.status === "dirty";
var isValid = (x) => x.status === "valid";
var isAsync = (x) => typeof Promise !== "undefined" && x instanceof Promise;

// node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/helpers/errorUtil.js
var errorUtil;
(function(errorUtil2) {
  errorUtil2.errToObj = (message) => typeof message === "string" ? { message } : message || {};
  errorUtil2.toString = (message) => typeof message === "string" ? message : message?.message;
})(errorUtil || (errorUtil = {}));

// node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/types.js
var ParseInputLazyPath = class {
  constructor(parent, value, path, key) {
    this._cachedPath = [];
    this.parent = parent;
    this.data = value;
    this._path = path;
    this._key = key;
  }
  get path() {
    if (!this._cachedPath.length) {
      if (Array.isArray(this._key)) {
        this._cachedPath.push(...this._path, ...this._key);
      } else {
        this._cachedPath.push(...this._path, this._key);
      }
    }
    return this._cachedPath;
  }
};
var handleResult = (ctx, result) => {
  if (isValid(result)) {
    return { success: true, data: result.value };
  } else {
    if (!ctx.common.issues.length) {
      throw new Error("Validation failed but no issues detected.");
    }
    return {
      success: false,
      get error() {
        if (this._error)
          return this._error;
        const error = new ZodError(ctx.common.issues);
        this._error = error;
        return this._error;
      }
    };
  }
};
function processCreateParams(params) {
  if (!params)
    return {};
  const { errorMap: errorMap2, invalid_type_error, required_error, description } = params;
  if (errorMap2 && (invalid_type_error || required_error)) {
    throw new Error(`Can't use "invalid_type_error" or "required_error" in conjunction with custom error map.`);
  }
  if (errorMap2)
    return { errorMap: errorMap2, description };
  const customMap = (iss, ctx) => {
    const { message } = params;
    if (iss.code === "invalid_enum_value") {
      return { message: message ?? ctx.defaultError };
    }
    if (typeof ctx.data === "undefined") {
      return { message: message ?? required_error ?? ctx.defaultError };
    }
    if (iss.code !== "invalid_type")
      return { message: ctx.defaultError };
    return { message: message ?? invalid_type_error ?? ctx.defaultError };
  };
  return { errorMap: customMap, description };
}
var ZodType = class {
  get description() {
    return this._def.description;
  }
  _getType(input) {
    return getParsedType(input.data);
  }
  _getOrReturnCtx(input, ctx) {
    return ctx || {
      common: input.parent.common,
      data: input.data,
      parsedType: getParsedType(input.data),
      schemaErrorMap: this._def.errorMap,
      path: input.path,
      parent: input.parent
    };
  }
  _processInputParams(input) {
    return {
      status: new ParseStatus(),
      ctx: {
        common: input.parent.common,
        data: input.data,
        parsedType: getParsedType(input.data),
        schemaErrorMap: this._def.errorMap,
        path: input.path,
        parent: input.parent
      }
    };
  }
  _parseSync(input) {
    const result = this._parse(input);
    if (isAsync(result)) {
      throw new Error("Synchronous parse encountered promise.");
    }
    return result;
  }
  _parseAsync(input) {
    const result = this._parse(input);
    return Promise.resolve(result);
  }
  parse(data, params) {
    const result = this.safeParse(data, params);
    if (result.success)
      return result.data;
    throw result.error;
  }
  safeParse(data, params) {
    const ctx = {
      common: {
        issues: [],
        async: params?.async ?? false,
        contextualErrorMap: params?.errorMap
      },
      path: params?.path || [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    const result = this._parseSync({ data, path: ctx.path, parent: ctx });
    return handleResult(ctx, result);
  }
  "~validate"(data) {
    const ctx = {
      common: {
        issues: [],
        async: !!this["~standard"].async
      },
      path: [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    if (!this["~standard"].async) {
      try {
        const result = this._parseSync({ data, path: [], parent: ctx });
        return isValid(result) ? {
          value: result.value
        } : {
          issues: ctx.common.issues
        };
      } catch (err) {
        if (err?.message?.toLowerCase()?.includes("encountered")) {
          this["~standard"].async = true;
        }
        ctx.common = {
          issues: [],
          async: true
        };
      }
    }
    return this._parseAsync({ data, path: [], parent: ctx }).then((result) => isValid(result) ? {
      value: result.value
    } : {
      issues: ctx.common.issues
    });
  }
  async parseAsync(data, params) {
    const result = await this.safeParseAsync(data, params);
    if (result.success)
      return result.data;
    throw result.error;
  }
  async safeParseAsync(data, params) {
    const ctx = {
      common: {
        issues: [],
        contextualErrorMap: params?.errorMap,
        async: true
      },
      path: params?.path || [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    const maybeAsyncResult = this._parse({ data, path: ctx.path, parent: ctx });
    const result = await (isAsync(maybeAsyncResult) ? maybeAsyncResult : Promise.resolve(maybeAsyncResult));
    return handleResult(ctx, result);
  }
  refine(check, message) {
    const getIssueProperties = (val) => {
      if (typeof message === "string" || typeof message === "undefined") {
        return { message };
      } else if (typeof message === "function") {
        return message(val);
      } else {
        return message;
      }
    };
    return this._refinement((val, ctx) => {
      const result = check(val);
      const setError = () => ctx.addIssue({
        code: ZodIssueCode.custom,
        ...getIssueProperties(val)
      });
      if (typeof Promise !== "undefined" && result instanceof Promise) {
        return result.then((data) => {
          if (!data) {
            setError();
            return false;
          } else {
            return true;
          }
        });
      }
      if (!result) {
        setError();
        return false;
      } else {
        return true;
      }
    });
  }
  refinement(check, refinementData) {
    return this._refinement((val, ctx) => {
      if (!check(val)) {
        ctx.addIssue(typeof refinementData === "function" ? refinementData(val, ctx) : refinementData);
        return false;
      } else {
        return true;
      }
    });
  }
  _refinement(refinement) {
    return new ZodEffects({
      schema: this,
      typeName: ZodFirstPartyTypeKind.ZodEffects,
      effect: { type: "refinement", refinement }
    });
  }
  superRefine(refinement) {
    return this._refinement(refinement);
  }
  constructor(def) {
    this.spa = this.safeParseAsync;
    this._def = def;
    this.parse = this.parse.bind(this);
    this.safeParse = this.safeParse.bind(this);
    this.parseAsync = this.parseAsync.bind(this);
    this.safeParseAsync = this.safeParseAsync.bind(this);
    this.spa = this.spa.bind(this);
    this.refine = this.refine.bind(this);
    this.refinement = this.refinement.bind(this);
    this.superRefine = this.superRefine.bind(this);
    this.optional = this.optional.bind(this);
    this.nullable = this.nullable.bind(this);
    this.nullish = this.nullish.bind(this);
    this.array = this.array.bind(this);
    this.promise = this.promise.bind(this);
    this.or = this.or.bind(this);
    this.and = this.and.bind(this);
    this.transform = this.transform.bind(this);
    this.brand = this.brand.bind(this);
    this.default = this.default.bind(this);
    this.catch = this.catch.bind(this);
    this.describe = this.describe.bind(this);
    this.pipe = this.pipe.bind(this);
    this.readonly = this.readonly.bind(this);
    this.isNullable = this.isNullable.bind(this);
    this.isOptional = this.isOptional.bind(this);
    this["~standard"] = {
      version: 1,
      vendor: "zod",
      validate: (data) => this["~validate"](data)
    };
  }
  optional() {
    return ZodOptional.create(this, this._def);
  }
  nullable() {
    return ZodNullable.create(this, this._def);
  }
  nullish() {
    return this.nullable().optional();
  }
  array() {
    return ZodArray.create(this);
  }
  promise() {
    return ZodPromise.create(this, this._def);
  }
  or(option) {
    return ZodUnion.create([this, option], this._def);
  }
  and(incoming) {
    return ZodIntersection.create(this, incoming, this._def);
  }
  transform(transform) {
    return new ZodEffects({
      ...processCreateParams(this._def),
      schema: this,
      typeName: ZodFirstPartyTypeKind.ZodEffects,
      effect: { type: "transform", transform }
    });
  }
  default(def) {
    const defaultValueFunc = typeof def === "function" ? def : () => def;
    return new ZodDefault({
      ...processCreateParams(this._def),
      innerType: this,
      defaultValue: defaultValueFunc,
      typeName: ZodFirstPartyTypeKind.ZodDefault
    });
  }
  brand() {
    return new ZodBranded({
      typeName: ZodFirstPartyTypeKind.ZodBranded,
      type: this,
      ...processCreateParams(this._def)
    });
  }
  catch(def) {
    const catchValueFunc = typeof def === "function" ? def : () => def;
    return new ZodCatch({
      ...processCreateParams(this._def),
      innerType: this,
      catchValue: catchValueFunc,
      typeName: ZodFirstPartyTypeKind.ZodCatch
    });
  }
  describe(description) {
    const This = this.constructor;
    return new This({
      ...this._def,
      description
    });
  }
  pipe(target) {
    return ZodPipeline.create(this, target);
  }
  readonly() {
    return ZodReadonly.create(this);
  }
  isOptional() {
    return this.safeParse(void 0).success;
  }
  isNullable() {
    return this.safeParse(null).success;
  }
};
var cuidRegex = /^c[^\s-]{8,}$/i;
var cuid2Regex = /^[0-9a-z]+$/;
var ulidRegex = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
var uuidRegex = /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i;
var nanoidRegex = /^[a-z0-9_-]{21}$/i;
var jwtRegex = /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/;
var durationRegex = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/;
var emailRegex = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i;
var _emojiRegex = `^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$`;
var emojiRegex;
var ipv4Regex = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv4CidrRegex = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/;
var ipv6Regex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/;
var ipv6CidrRegex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64Regex = /^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/;
var base64urlRegex = /^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/;
var dateRegexSource = `((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))`;
var dateRegex = new RegExp(`^${dateRegexSource}$`);
function timeRegexSource(args) {
  let secondsRegexSource = `[0-5]\\d`;
  if (args.precision) {
    secondsRegexSource = `${secondsRegexSource}\\.\\d{${args.precision}}`;
  } else if (args.precision == null) {
    secondsRegexSource = `${secondsRegexSource}(\\.\\d+)?`;
  }
  const secondsQuantifier = args.precision ? "+" : "?";
  return `([01]\\d|2[0-3]):[0-5]\\d(:${secondsRegexSource})${secondsQuantifier}`;
}
function timeRegex(args) {
  return new RegExp(`^${timeRegexSource(args)}$`);
}
function datetimeRegex(args) {
  let regex = `${dateRegexSource}T${timeRegexSource(args)}`;
  const opts = [];
  opts.push(args.local ? `Z?` : `Z`);
  if (args.offset)
    opts.push(`([+-]\\d{2}:?\\d{2})`);
  regex = `${regex}(${opts.join("|")})`;
  return new RegExp(`^${regex}$`);
}
function isValidIP(ip, version) {
  if ((version === "v4" || !version) && ipv4Regex.test(ip)) {
    return true;
  }
  if ((version === "v6" || !version) && ipv6Regex.test(ip)) {
    return true;
  }
  return false;
}
function isValidJWT(jwt, alg) {
  if (!jwtRegex.test(jwt))
    return false;
  try {
    const [header] = jwt.split(".");
    if (!header)
      return false;
    const base64 = header.replace(/-/g, "+").replace(/_/g, "/").padEnd(header.length + (4 - header.length % 4) % 4, "=");
    const decoded = JSON.parse(atob(base64));
    if (typeof decoded !== "object" || decoded === null)
      return false;
    if ("typ" in decoded && decoded?.typ !== "JWT")
      return false;
    if (!decoded.alg)
      return false;
    if (alg && decoded.alg !== alg)
      return false;
    return true;
  } catch {
    return false;
  }
}
function isValidCidr(ip, version) {
  if ((version === "v4" || !version) && ipv4CidrRegex.test(ip)) {
    return true;
  }
  if ((version === "v6" || !version) && ipv6CidrRegex.test(ip)) {
    return true;
  }
  return false;
}
var ZodString = class _ZodString extends ZodType {
  _parse(input) {
    if (this._def.coerce) {
      input.data = String(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.string) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.string,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    const status = new ParseStatus();
    let ctx = void 0;
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        if (input.data.length < check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            minimum: check.value,
            type: "string",
            inclusive: true,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        if (input.data.length > check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            maximum: check.value,
            type: "string",
            inclusive: true,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "length") {
        const tooBig = input.data.length > check.value;
        const tooSmall = input.data.length < check.value;
        if (tooBig || tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          if (tooBig) {
            addIssueToContext(ctx, {
              code: ZodIssueCode.too_big,
              maximum: check.value,
              type: "string",
              inclusive: true,
              exact: true,
              message: check.message
            });
          } else if (tooSmall) {
            addIssueToContext(ctx, {
              code: ZodIssueCode.too_small,
              minimum: check.value,
              type: "string",
              inclusive: true,
              exact: true,
              message: check.message
            });
          }
          status.dirty();
        }
      } else if (check.kind === "email") {
        if (!emailRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "email",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "emoji") {
        if (!emojiRegex) {
          emojiRegex = new RegExp(_emojiRegex, "u");
        }
        if (!emojiRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "emoji",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "uuid") {
        if (!uuidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "uuid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "nanoid") {
        if (!nanoidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "nanoid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "cuid") {
        if (!cuidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cuid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "cuid2") {
        if (!cuid2Regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cuid2",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "ulid") {
        if (!ulidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "ulid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "url") {
        try {
          new URL(input.data);
        } catch {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "url",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "regex") {
        check.regex.lastIndex = 0;
        const testResult = check.regex.test(input.data);
        if (!testResult) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "regex",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "trim") {
        input.data = input.data.trim();
      } else if (check.kind === "includes") {
        if (!input.data.includes(check.value, check.position)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { includes: check.value, position: check.position },
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "toLowerCase") {
        input.data = input.data.toLowerCase();
      } else if (check.kind === "toUpperCase") {
        input.data = input.data.toUpperCase();
      } else if (check.kind === "startsWith") {
        if (!input.data.startsWith(check.value)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { startsWith: check.value },
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "endsWith") {
        if (!input.data.endsWith(check.value)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { endsWith: check.value },
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "datetime") {
        const regex = datetimeRegex(check);
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "datetime",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "date") {
        const regex = dateRegex;
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "date",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "time") {
        const regex = timeRegex(check);
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "time",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "duration") {
        if (!durationRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "duration",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "ip") {
        if (!isValidIP(input.data, check.version)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "ip",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "jwt") {
        if (!isValidJWT(input.data, check.alg)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "jwt",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "cidr") {
        if (!isValidCidr(input.data, check.version)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cidr",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "base64") {
        if (!base64Regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "base64",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "base64url") {
        if (!base64urlRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "base64url",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status.value, value: input.data };
  }
  _regex(regex, validation, message) {
    return this.refinement((data) => regex.test(data), {
      validation,
      code: ZodIssueCode.invalid_string,
      ...errorUtil.errToObj(message)
    });
  }
  _addCheck(check) {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  email(message) {
    return this._addCheck({ kind: "email", ...errorUtil.errToObj(message) });
  }
  url(message) {
    return this._addCheck({ kind: "url", ...errorUtil.errToObj(message) });
  }
  emoji(message) {
    return this._addCheck({ kind: "emoji", ...errorUtil.errToObj(message) });
  }
  uuid(message) {
    return this._addCheck({ kind: "uuid", ...errorUtil.errToObj(message) });
  }
  nanoid(message) {
    return this._addCheck({ kind: "nanoid", ...errorUtil.errToObj(message) });
  }
  cuid(message) {
    return this._addCheck({ kind: "cuid", ...errorUtil.errToObj(message) });
  }
  cuid2(message) {
    return this._addCheck({ kind: "cuid2", ...errorUtil.errToObj(message) });
  }
  ulid(message) {
    return this._addCheck({ kind: "ulid", ...errorUtil.errToObj(message) });
  }
  base64(message) {
    return this._addCheck({ kind: "base64", ...errorUtil.errToObj(message) });
  }
  base64url(message) {
    return this._addCheck({
      kind: "base64url",
      ...errorUtil.errToObj(message)
    });
  }
  jwt(options) {
    return this._addCheck({ kind: "jwt", ...errorUtil.errToObj(options) });
  }
  ip(options) {
    return this._addCheck({ kind: "ip", ...errorUtil.errToObj(options) });
  }
  cidr(options) {
    return this._addCheck({ kind: "cidr", ...errorUtil.errToObj(options) });
  }
  datetime(options) {
    if (typeof options === "string") {
      return this._addCheck({
        kind: "datetime",
        precision: null,
        offset: false,
        local: false,
        message: options
      });
    }
    return this._addCheck({
      kind: "datetime",
      precision: typeof options?.precision === "undefined" ? null : options?.precision,
      offset: options?.offset ?? false,
      local: options?.local ?? false,
      ...errorUtil.errToObj(options?.message)
    });
  }
  date(message) {
    return this._addCheck({ kind: "date", message });
  }
  time(options) {
    if (typeof options === "string") {
      return this._addCheck({
        kind: "time",
        precision: null,
        message: options
      });
    }
    return this._addCheck({
      kind: "time",
      precision: typeof options?.precision === "undefined" ? null : options?.precision,
      ...errorUtil.errToObj(options?.message)
    });
  }
  duration(message) {
    return this._addCheck({ kind: "duration", ...errorUtil.errToObj(message) });
  }
  regex(regex, message) {
    return this._addCheck({
      kind: "regex",
      regex,
      ...errorUtil.errToObj(message)
    });
  }
  includes(value, options) {
    return this._addCheck({
      kind: "includes",
      value,
      position: options?.position,
      ...errorUtil.errToObj(options?.message)
    });
  }
  startsWith(value, message) {
    return this._addCheck({
      kind: "startsWith",
      value,
      ...errorUtil.errToObj(message)
    });
  }
  endsWith(value, message) {
    return this._addCheck({
      kind: "endsWith",
      value,
      ...errorUtil.errToObj(message)
    });
  }
  min(minLength, message) {
    return this._addCheck({
      kind: "min",
      value: minLength,
      ...errorUtil.errToObj(message)
    });
  }
  max(maxLength, message) {
    return this._addCheck({
      kind: "max",
      value: maxLength,
      ...errorUtil.errToObj(message)
    });
  }
  length(len, message) {
    return this._addCheck({
      kind: "length",
      value: len,
      ...errorUtil.errToObj(message)
    });
  }
  /**
   * Equivalent to `.min(1)`
   */
  nonempty(message) {
    return this.min(1, errorUtil.errToObj(message));
  }
  trim() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "trim" }]
    });
  }
  toLowerCase() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "toLowerCase" }]
    });
  }
  toUpperCase() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "toUpperCase" }]
    });
  }
  get isDatetime() {
    return !!this._def.checks.find((ch) => ch.kind === "datetime");
  }
  get isDate() {
    return !!this._def.checks.find((ch) => ch.kind === "date");
  }
  get isTime() {
    return !!this._def.checks.find((ch) => ch.kind === "time");
  }
  get isDuration() {
    return !!this._def.checks.find((ch) => ch.kind === "duration");
  }
  get isEmail() {
    return !!this._def.checks.find((ch) => ch.kind === "email");
  }
  get isURL() {
    return !!this._def.checks.find((ch) => ch.kind === "url");
  }
  get isEmoji() {
    return !!this._def.checks.find((ch) => ch.kind === "emoji");
  }
  get isUUID() {
    return !!this._def.checks.find((ch) => ch.kind === "uuid");
  }
  get isNANOID() {
    return !!this._def.checks.find((ch) => ch.kind === "nanoid");
  }
  get isCUID() {
    return !!this._def.checks.find((ch) => ch.kind === "cuid");
  }
  get isCUID2() {
    return !!this._def.checks.find((ch) => ch.kind === "cuid2");
  }
  get isULID() {
    return !!this._def.checks.find((ch) => ch.kind === "ulid");
  }
  get isIP() {
    return !!this._def.checks.find((ch) => ch.kind === "ip");
  }
  get isCIDR() {
    return !!this._def.checks.find((ch) => ch.kind === "cidr");
  }
  get isBase64() {
    return !!this._def.checks.find((ch) => ch.kind === "base64");
  }
  get isBase64url() {
    return !!this._def.checks.find((ch) => ch.kind === "base64url");
  }
  get minLength() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxLength() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
};
ZodString.create = (params) => {
  return new ZodString({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodString,
    coerce: params?.coerce ?? false,
    ...processCreateParams(params)
  });
};
function floatSafeRemainder(val, step) {
  const valDecCount = (val.toString().split(".")[1] || "").length;
  const stepDecCount = (step.toString().split(".")[1] || "").length;
  const decCount = valDecCount > stepDecCount ? valDecCount : stepDecCount;
  const valInt = Number.parseInt(val.toFixed(decCount).replace(".", ""));
  const stepInt = Number.parseInt(step.toFixed(decCount).replace(".", ""));
  return valInt % stepInt / 10 ** decCount;
}
var ZodNumber = class _ZodNumber extends ZodType {
  constructor() {
    super(...arguments);
    this.min = this.gte;
    this.max = this.lte;
    this.step = this.multipleOf;
  }
  _parse(input) {
    if (this._def.coerce) {
      input.data = Number(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.number) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.number,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    let ctx = void 0;
    const status = new ParseStatus();
    for (const check of this._def.checks) {
      if (check.kind === "int") {
        if (!util.isInteger(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_type,
            expected: "integer",
            received: "float",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "min") {
        const tooSmall = check.inclusive ? input.data < check.value : input.data <= check.value;
        if (tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            minimum: check.value,
            type: "number",
            inclusive: check.inclusive,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        const tooBig = check.inclusive ? input.data > check.value : input.data >= check.value;
        if (tooBig) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            maximum: check.value,
            type: "number",
            inclusive: check.inclusive,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "multipleOf") {
        if (floatSafeRemainder(input.data, check.value) !== 0) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_multiple_of,
            multipleOf: check.value,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "finite") {
        if (!Number.isFinite(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_finite,
            message: check.message
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status.value, value: input.data };
  }
  gte(value, message) {
    return this.setLimit("min", value, true, errorUtil.toString(message));
  }
  gt(value, message) {
    return this.setLimit("min", value, false, errorUtil.toString(message));
  }
  lte(value, message) {
    return this.setLimit("max", value, true, errorUtil.toString(message));
  }
  lt(value, message) {
    return this.setLimit("max", value, false, errorUtil.toString(message));
  }
  setLimit(kind, value, inclusive, message) {
    return new _ZodNumber({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind,
          value,
          inclusive,
          message: errorUtil.toString(message)
        }
      ]
    });
  }
  _addCheck(check) {
    return new _ZodNumber({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  int(message) {
    return this._addCheck({
      kind: "int",
      message: errorUtil.toString(message)
    });
  }
  positive(message) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  negative(message) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  nonpositive(message) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  nonnegative(message) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  multipleOf(value, message) {
    return this._addCheck({
      kind: "multipleOf",
      value,
      message: errorUtil.toString(message)
    });
  }
  finite(message) {
    return this._addCheck({
      kind: "finite",
      message: errorUtil.toString(message)
    });
  }
  safe(message) {
    return this._addCheck({
      kind: "min",
      inclusive: true,
      value: Number.MIN_SAFE_INTEGER,
      message: errorUtil.toString(message)
    })._addCheck({
      kind: "max",
      inclusive: true,
      value: Number.MAX_SAFE_INTEGER,
      message: errorUtil.toString(message)
    });
  }
  get minValue() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxValue() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
  get isInt() {
    return !!this._def.checks.find((ch) => ch.kind === "int" || ch.kind === "multipleOf" && util.isInteger(ch.value));
  }
  get isFinite() {
    let max = null;
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "finite" || ch.kind === "int" || ch.kind === "multipleOf") {
        return true;
      } else if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      } else if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return Number.isFinite(min) && Number.isFinite(max);
  }
};
ZodNumber.create = (params) => {
  return new ZodNumber({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodNumber,
    coerce: params?.coerce || false,
    ...processCreateParams(params)
  });
};
var ZodBigInt = class _ZodBigInt extends ZodType {
  constructor() {
    super(...arguments);
    this.min = this.gte;
    this.max = this.lte;
  }
  _parse(input) {
    if (this._def.coerce) {
      try {
        input.data = BigInt(input.data);
      } catch {
        return this._getInvalidInput(input);
      }
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.bigint) {
      return this._getInvalidInput(input);
    }
    let ctx = void 0;
    const status = new ParseStatus();
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        const tooSmall = check.inclusive ? input.data < check.value : input.data <= check.value;
        if (tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            type: "bigint",
            minimum: check.value,
            inclusive: check.inclusive,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        const tooBig = check.inclusive ? input.data > check.value : input.data >= check.value;
        if (tooBig) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            type: "bigint",
            maximum: check.value,
            inclusive: check.inclusive,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "multipleOf") {
        if (input.data % check.value !== BigInt(0)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_multiple_of,
            multipleOf: check.value,
            message: check.message
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status.value, value: input.data };
  }
  _getInvalidInput(input) {
    const ctx = this._getOrReturnCtx(input);
    addIssueToContext(ctx, {
      code: ZodIssueCode.invalid_type,
      expected: ZodParsedType.bigint,
      received: ctx.parsedType
    });
    return INVALID;
  }
  gte(value, message) {
    return this.setLimit("min", value, true, errorUtil.toString(message));
  }
  gt(value, message) {
    return this.setLimit("min", value, false, errorUtil.toString(message));
  }
  lte(value, message) {
    return this.setLimit("max", value, true, errorUtil.toString(message));
  }
  lt(value, message) {
    return this.setLimit("max", value, false, errorUtil.toString(message));
  }
  setLimit(kind, value, inclusive, message) {
    return new _ZodBigInt({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind,
          value,
          inclusive,
          message: errorUtil.toString(message)
        }
      ]
    });
  }
  _addCheck(check) {
    return new _ZodBigInt({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  positive(message) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  negative(message) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  nonpositive(message) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  nonnegative(message) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  multipleOf(value, message) {
    return this._addCheck({
      kind: "multipleOf",
      value,
      message: errorUtil.toString(message)
    });
  }
  get minValue() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxValue() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
};
ZodBigInt.create = (params) => {
  return new ZodBigInt({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodBigInt,
    coerce: params?.coerce ?? false,
    ...processCreateParams(params)
  });
};
var ZodBoolean = class extends ZodType {
  _parse(input) {
    if (this._def.coerce) {
      input.data = Boolean(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.boolean) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.boolean,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodBoolean.create = (params) => {
  return new ZodBoolean({
    typeName: ZodFirstPartyTypeKind.ZodBoolean,
    coerce: params?.coerce || false,
    ...processCreateParams(params)
  });
};
var ZodDate = class _ZodDate extends ZodType {
  _parse(input) {
    if (this._def.coerce) {
      input.data = new Date(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.date) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.date,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    if (Number.isNaN(input.data.getTime())) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_date
      });
      return INVALID;
    }
    const status = new ParseStatus();
    let ctx = void 0;
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        if (input.data.getTime() < check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            message: check.message,
            inclusive: true,
            exact: false,
            minimum: check.value,
            type: "date"
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        if (input.data.getTime() > check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            message: check.message,
            inclusive: true,
            exact: false,
            maximum: check.value,
            type: "date"
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return {
      status: status.value,
      value: new Date(input.data.getTime())
    };
  }
  _addCheck(check) {
    return new _ZodDate({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  min(minDate, message) {
    return this._addCheck({
      kind: "min",
      value: minDate.getTime(),
      message: errorUtil.toString(message)
    });
  }
  max(maxDate, message) {
    return this._addCheck({
      kind: "max",
      value: maxDate.getTime(),
      message: errorUtil.toString(message)
    });
  }
  get minDate() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min != null ? new Date(min) : null;
  }
  get maxDate() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max != null ? new Date(max) : null;
  }
};
ZodDate.create = (params) => {
  return new ZodDate({
    checks: [],
    coerce: params?.coerce || false,
    typeName: ZodFirstPartyTypeKind.ZodDate,
    ...processCreateParams(params)
  });
};
var ZodSymbol = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.symbol) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.symbol,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodSymbol.create = (params) => {
  return new ZodSymbol({
    typeName: ZodFirstPartyTypeKind.ZodSymbol,
    ...processCreateParams(params)
  });
};
var ZodUndefined = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.undefined) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.undefined,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodUndefined.create = (params) => {
  return new ZodUndefined({
    typeName: ZodFirstPartyTypeKind.ZodUndefined,
    ...processCreateParams(params)
  });
};
var ZodNull = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.null) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.null,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodNull.create = (params) => {
  return new ZodNull({
    typeName: ZodFirstPartyTypeKind.ZodNull,
    ...processCreateParams(params)
  });
};
var ZodAny = class extends ZodType {
  constructor() {
    super(...arguments);
    this._any = true;
  }
  _parse(input) {
    return OK(input.data);
  }
};
ZodAny.create = (params) => {
  return new ZodAny({
    typeName: ZodFirstPartyTypeKind.ZodAny,
    ...processCreateParams(params)
  });
};
var ZodUnknown = class extends ZodType {
  constructor() {
    super(...arguments);
    this._unknown = true;
  }
  _parse(input) {
    return OK(input.data);
  }
};
ZodUnknown.create = (params) => {
  return new ZodUnknown({
    typeName: ZodFirstPartyTypeKind.ZodUnknown,
    ...processCreateParams(params)
  });
};
var ZodNever = class extends ZodType {
  _parse(input) {
    const ctx = this._getOrReturnCtx(input);
    addIssueToContext(ctx, {
      code: ZodIssueCode.invalid_type,
      expected: ZodParsedType.never,
      received: ctx.parsedType
    });
    return INVALID;
  }
};
ZodNever.create = (params) => {
  return new ZodNever({
    typeName: ZodFirstPartyTypeKind.ZodNever,
    ...processCreateParams(params)
  });
};
var ZodVoid = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.undefined) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.void,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodVoid.create = (params) => {
  return new ZodVoid({
    typeName: ZodFirstPartyTypeKind.ZodVoid,
    ...processCreateParams(params)
  });
};
var ZodArray = class _ZodArray extends ZodType {
  _parse(input) {
    const { ctx, status } = this._processInputParams(input);
    const def = this._def;
    if (ctx.parsedType !== ZodParsedType.array) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.array,
        received: ctx.parsedType
      });
      return INVALID;
    }
    if (def.exactLength !== null) {
      const tooBig = ctx.data.length > def.exactLength.value;
      const tooSmall = ctx.data.length < def.exactLength.value;
      if (tooBig || tooSmall) {
        addIssueToContext(ctx, {
          code: tooBig ? ZodIssueCode.too_big : ZodIssueCode.too_small,
          minimum: tooSmall ? def.exactLength.value : void 0,
          maximum: tooBig ? def.exactLength.value : void 0,
          type: "array",
          inclusive: true,
          exact: true,
          message: def.exactLength.message
        });
        status.dirty();
      }
    }
    if (def.minLength !== null) {
      if (ctx.data.length < def.minLength.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_small,
          minimum: def.minLength.value,
          type: "array",
          inclusive: true,
          exact: false,
          message: def.minLength.message
        });
        status.dirty();
      }
    }
    if (def.maxLength !== null) {
      if (ctx.data.length > def.maxLength.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_big,
          maximum: def.maxLength.value,
          type: "array",
          inclusive: true,
          exact: false,
          message: def.maxLength.message
        });
        status.dirty();
      }
    }
    if (ctx.common.async) {
      return Promise.all([...ctx.data].map((item, i) => {
        return def.type._parseAsync(new ParseInputLazyPath(ctx, item, ctx.path, i));
      })).then((result2) => {
        return ParseStatus.mergeArray(status, result2);
      });
    }
    const result = [...ctx.data].map((item, i) => {
      return def.type._parseSync(new ParseInputLazyPath(ctx, item, ctx.path, i));
    });
    return ParseStatus.mergeArray(status, result);
  }
  get element() {
    return this._def.type;
  }
  min(minLength, message) {
    return new _ZodArray({
      ...this._def,
      minLength: { value: minLength, message: errorUtil.toString(message) }
    });
  }
  max(maxLength, message) {
    return new _ZodArray({
      ...this._def,
      maxLength: { value: maxLength, message: errorUtil.toString(message) }
    });
  }
  length(len, message) {
    return new _ZodArray({
      ...this._def,
      exactLength: { value: len, message: errorUtil.toString(message) }
    });
  }
  nonempty(message) {
    return this.min(1, message);
  }
};
ZodArray.create = (schema, params) => {
  return new ZodArray({
    type: schema,
    minLength: null,
    maxLength: null,
    exactLength: null,
    typeName: ZodFirstPartyTypeKind.ZodArray,
    ...processCreateParams(params)
  });
};
function deepPartialify(schema) {
  if (schema instanceof ZodObject) {
    const newShape = {};
    for (const key in schema.shape) {
      const fieldSchema = schema.shape[key];
      newShape[key] = ZodOptional.create(deepPartialify(fieldSchema));
    }
    return new ZodObject({
      ...schema._def,
      shape: () => newShape
    });
  } else if (schema instanceof ZodArray) {
    return new ZodArray({
      ...schema._def,
      type: deepPartialify(schema.element)
    });
  } else if (schema instanceof ZodOptional) {
    return ZodOptional.create(deepPartialify(schema.unwrap()));
  } else if (schema instanceof ZodNullable) {
    return ZodNullable.create(deepPartialify(schema.unwrap()));
  } else if (schema instanceof ZodTuple) {
    return ZodTuple.create(schema.items.map((item) => deepPartialify(item)));
  } else {
    return schema;
  }
}
var ZodObject = class _ZodObject extends ZodType {
  constructor() {
    super(...arguments);
    this._cached = null;
    this.nonstrict = this.passthrough;
    this.augment = this.extend;
  }
  _getCached() {
    if (this._cached !== null)
      return this._cached;
    const shape = this._def.shape();
    const keys = util.objectKeys(shape);
    this._cached = { shape, keys };
    return this._cached;
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.object) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    const { status, ctx } = this._processInputParams(input);
    const { shape, keys: shapeKeys } = this._getCached();
    const extraKeys = [];
    if (!(this._def.catchall instanceof ZodNever && this._def.unknownKeys === "strip")) {
      for (const key in ctx.data) {
        if (!shapeKeys.includes(key)) {
          extraKeys.push(key);
        }
      }
    }
    const pairs = [];
    for (const key of shapeKeys) {
      const keyValidator = shape[key];
      const value = ctx.data[key];
      pairs.push({
        key: { status: "valid", value: key },
        value: keyValidator._parse(new ParseInputLazyPath(ctx, value, ctx.path, key)),
        alwaysSet: key in ctx.data
      });
    }
    if (this._def.catchall instanceof ZodNever) {
      const unknownKeys = this._def.unknownKeys;
      if (unknownKeys === "passthrough") {
        for (const key of extraKeys) {
          pairs.push({
            key: { status: "valid", value: key },
            value: { status: "valid", value: ctx.data[key] }
          });
        }
      } else if (unknownKeys === "strict") {
        if (extraKeys.length > 0) {
          addIssueToContext(ctx, {
            code: ZodIssueCode.unrecognized_keys,
            keys: extraKeys
          });
          status.dirty();
        }
      } else if (unknownKeys === "strip") {
      } else {
        throw new Error(`Internal ZodObject error: invalid unknownKeys value.`);
      }
    } else {
      const catchall = this._def.catchall;
      for (const key of extraKeys) {
        const value = ctx.data[key];
        pairs.push({
          key: { status: "valid", value: key },
          value: catchall._parse(
            new ParseInputLazyPath(ctx, value, ctx.path, key)
            //, ctx.child(key), value, getParsedType(value)
          ),
          alwaysSet: key in ctx.data
        });
      }
    }
    if (ctx.common.async) {
      return Promise.resolve().then(async () => {
        const syncPairs = [];
        for (const pair of pairs) {
          const key = await pair.key;
          const value = await pair.value;
          syncPairs.push({
            key,
            value,
            alwaysSet: pair.alwaysSet
          });
        }
        return syncPairs;
      }).then((syncPairs) => {
        return ParseStatus.mergeObjectSync(status, syncPairs);
      });
    } else {
      return ParseStatus.mergeObjectSync(status, pairs);
    }
  }
  get shape() {
    return this._def.shape();
  }
  strict(message) {
    errorUtil.errToObj;
    return new _ZodObject({
      ...this._def,
      unknownKeys: "strict",
      ...message !== void 0 ? {
        errorMap: (issue, ctx) => {
          const defaultError = this._def.errorMap?.(issue, ctx).message ?? ctx.defaultError;
          if (issue.code === "unrecognized_keys")
            return {
              message: errorUtil.errToObj(message).message ?? defaultError
            };
          return {
            message: defaultError
          };
        }
      } : {}
    });
  }
  strip() {
    return new _ZodObject({
      ...this._def,
      unknownKeys: "strip"
    });
  }
  passthrough() {
    return new _ZodObject({
      ...this._def,
      unknownKeys: "passthrough"
    });
  }
  // const AugmentFactory =
  //   <Def extends ZodObjectDef>(def: Def) =>
  //   <Augmentation extends ZodRawShape>(
  //     augmentation: Augmentation
  //   ): ZodObject<
  //     extendShape<ReturnType<Def["shape"]>, Augmentation>,
  //     Def["unknownKeys"],
  //     Def["catchall"]
  //   > => {
  //     return new ZodObject({
  //       ...def,
  //       shape: () => ({
  //         ...def.shape(),
  //         ...augmentation,
  //       }),
  //     }) as any;
  //   };
  extend(augmentation) {
    return new _ZodObject({
      ...this._def,
      shape: () => ({
        ...this._def.shape(),
        ...augmentation
      })
    });
  }
  /**
   * Prior to zod@1.0.12 there was a bug in the
   * inferred type of merged objects. Please
   * upgrade if you are experiencing issues.
   */
  merge(merging) {
    const merged = new _ZodObject({
      unknownKeys: merging._def.unknownKeys,
      catchall: merging._def.catchall,
      shape: () => ({
        ...this._def.shape(),
        ...merging._def.shape()
      }),
      typeName: ZodFirstPartyTypeKind.ZodObject
    });
    return merged;
  }
  // merge<
  //   Incoming extends AnyZodObject,
  //   Augmentation extends Incoming["shape"],
  //   NewOutput extends {
  //     [k in keyof Augmentation | keyof Output]: k extends keyof Augmentation
  //       ? Augmentation[k]["_output"]
  //       : k extends keyof Output
  //       ? Output[k]
  //       : never;
  //   },
  //   NewInput extends {
  //     [k in keyof Augmentation | keyof Input]: k extends keyof Augmentation
  //       ? Augmentation[k]["_input"]
  //       : k extends keyof Input
  //       ? Input[k]
  //       : never;
  //   }
  // >(
  //   merging: Incoming
  // ): ZodObject<
  //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
  //   Incoming["_def"]["unknownKeys"],
  //   Incoming["_def"]["catchall"],
  //   NewOutput,
  //   NewInput
  // > {
  //   const merged: any = new ZodObject({
  //     unknownKeys: merging._def.unknownKeys,
  //     catchall: merging._def.catchall,
  //     shape: () =>
  //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
  //     typeName: ZodFirstPartyTypeKind.ZodObject,
  //   }) as any;
  //   return merged;
  // }
  setKey(key, schema) {
    return this.augment({ [key]: schema });
  }
  // merge<Incoming extends AnyZodObject>(
  //   merging: Incoming
  // ): //ZodObject<T & Incoming["_shape"], UnknownKeys, Catchall> = (merging) => {
  // ZodObject<
  //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
  //   Incoming["_def"]["unknownKeys"],
  //   Incoming["_def"]["catchall"]
  // > {
  //   // const mergedShape = objectUtil.mergeShapes(
  //   //   this._def.shape(),
  //   //   merging._def.shape()
  //   // );
  //   const merged: any = new ZodObject({
  //     unknownKeys: merging._def.unknownKeys,
  //     catchall: merging._def.catchall,
  //     shape: () =>
  //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
  //     typeName: ZodFirstPartyTypeKind.ZodObject,
  //   }) as any;
  //   return merged;
  // }
  catchall(index) {
    return new _ZodObject({
      ...this._def,
      catchall: index
    });
  }
  pick(mask) {
    const shape = {};
    for (const key of util.objectKeys(mask)) {
      if (mask[key] && this.shape[key]) {
        shape[key] = this.shape[key];
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => shape
    });
  }
  omit(mask) {
    const shape = {};
    for (const key of util.objectKeys(this.shape)) {
      if (!mask[key]) {
        shape[key] = this.shape[key];
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => shape
    });
  }
  /**
   * @deprecated
   */
  deepPartial() {
    return deepPartialify(this);
  }
  partial(mask) {
    const newShape = {};
    for (const key of util.objectKeys(this.shape)) {
      const fieldSchema = this.shape[key];
      if (mask && !mask[key]) {
        newShape[key] = fieldSchema;
      } else {
        newShape[key] = fieldSchema.optional();
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => newShape
    });
  }
  required(mask) {
    const newShape = {};
    for (const key of util.objectKeys(this.shape)) {
      if (mask && !mask[key]) {
        newShape[key] = this.shape[key];
      } else {
        const fieldSchema = this.shape[key];
        let newField = fieldSchema;
        while (newField instanceof ZodOptional) {
          newField = newField._def.innerType;
        }
        newShape[key] = newField;
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => newShape
    });
  }
  keyof() {
    return createZodEnum(util.objectKeys(this.shape));
  }
};
ZodObject.create = (shape, params) => {
  return new ZodObject({
    shape: () => shape,
    unknownKeys: "strip",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
ZodObject.strictCreate = (shape, params) => {
  return new ZodObject({
    shape: () => shape,
    unknownKeys: "strict",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
ZodObject.lazycreate = (shape, params) => {
  return new ZodObject({
    shape,
    unknownKeys: "strip",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
var ZodUnion = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const options = this._def.options;
    function handleResults(results) {
      for (const result of results) {
        if (result.result.status === "valid") {
          return result.result;
        }
      }
      for (const result of results) {
        if (result.result.status === "dirty") {
          ctx.common.issues.push(...result.ctx.common.issues);
          return result.result;
        }
      }
      const unionErrors = results.map((result) => new ZodError(result.ctx.common.issues));
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union,
        unionErrors
      });
      return INVALID;
    }
    if (ctx.common.async) {
      return Promise.all(options.map(async (option) => {
        const childCtx = {
          ...ctx,
          common: {
            ...ctx.common,
            issues: []
          },
          parent: null
        };
        return {
          result: await option._parseAsync({
            data: ctx.data,
            path: ctx.path,
            parent: childCtx
          }),
          ctx: childCtx
        };
      })).then(handleResults);
    } else {
      let dirty = void 0;
      const issues = [];
      for (const option of options) {
        const childCtx = {
          ...ctx,
          common: {
            ...ctx.common,
            issues: []
          },
          parent: null
        };
        const result = option._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: childCtx
        });
        if (result.status === "valid") {
          return result;
        } else if (result.status === "dirty" && !dirty) {
          dirty = { result, ctx: childCtx };
        }
        if (childCtx.common.issues.length) {
          issues.push(childCtx.common.issues);
        }
      }
      if (dirty) {
        ctx.common.issues.push(...dirty.ctx.common.issues);
        return dirty.result;
      }
      const unionErrors = issues.map((issues2) => new ZodError(issues2));
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union,
        unionErrors
      });
      return INVALID;
    }
  }
  get options() {
    return this._def.options;
  }
};
ZodUnion.create = (types, params) => {
  return new ZodUnion({
    options: types,
    typeName: ZodFirstPartyTypeKind.ZodUnion,
    ...processCreateParams(params)
  });
};
var getDiscriminator = (type) => {
  if (type instanceof ZodLazy) {
    return getDiscriminator(type.schema);
  } else if (type instanceof ZodEffects) {
    return getDiscriminator(type.innerType());
  } else if (type instanceof ZodLiteral) {
    return [type.value];
  } else if (type instanceof ZodEnum) {
    return type.options;
  } else if (type instanceof ZodNativeEnum) {
    return util.objectValues(type.enum);
  } else if (type instanceof ZodDefault) {
    return getDiscriminator(type._def.innerType);
  } else if (type instanceof ZodUndefined) {
    return [void 0];
  } else if (type instanceof ZodNull) {
    return [null];
  } else if (type instanceof ZodOptional) {
    return [void 0, ...getDiscriminator(type.unwrap())];
  } else if (type instanceof ZodNullable) {
    return [null, ...getDiscriminator(type.unwrap())];
  } else if (type instanceof ZodBranded) {
    return getDiscriminator(type.unwrap());
  } else if (type instanceof ZodReadonly) {
    return getDiscriminator(type.unwrap());
  } else if (type instanceof ZodCatch) {
    return getDiscriminator(type._def.innerType);
  } else {
    return [];
  }
};
var ZodDiscriminatedUnion = class _ZodDiscriminatedUnion extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.object) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const discriminator = this.discriminator;
    const discriminatorValue = ctx.data[discriminator];
    const option = this.optionsMap.get(discriminatorValue);
    if (!option) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union_discriminator,
        options: Array.from(this.optionsMap.keys()),
        path: [discriminator]
      });
      return INVALID;
    }
    if (ctx.common.async) {
      return option._parseAsync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
    } else {
      return option._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
    }
  }
  get discriminator() {
    return this._def.discriminator;
  }
  get options() {
    return this._def.options;
  }
  get optionsMap() {
    return this._def.optionsMap;
  }
  /**
   * The constructor of the discriminated union schema. Its behaviour is very similar to that of the normal z.union() constructor.
   * However, it only allows a union of objects, all of which need to share a discriminator property. This property must
   * have a different value for each object in the union.
   * @param discriminator the name of the discriminator property
   * @param types an array of object schemas
   * @param params
   */
  static create(discriminator, options, params) {
    const optionsMap = /* @__PURE__ */ new Map();
    for (const type of options) {
      const discriminatorValues = getDiscriminator(type.shape[discriminator]);
      if (!discriminatorValues.length) {
        throw new Error(`A discriminator value for key \`${discriminator}\` could not be extracted from all schema options`);
      }
      for (const value of discriminatorValues) {
        if (optionsMap.has(value)) {
          throw new Error(`Discriminator property ${String(discriminator)} has duplicate value ${String(value)}`);
        }
        optionsMap.set(value, type);
      }
    }
    return new _ZodDiscriminatedUnion({
      typeName: ZodFirstPartyTypeKind.ZodDiscriminatedUnion,
      discriminator,
      options,
      optionsMap,
      ...processCreateParams(params)
    });
  }
};
function mergeValues(a, b) {
  const aType = getParsedType(a);
  const bType = getParsedType(b);
  if (a === b) {
    return { valid: true, data: a };
  } else if (aType === ZodParsedType.object && bType === ZodParsedType.object) {
    const bKeys = util.objectKeys(b);
    const sharedKeys = util.objectKeys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    for (const key of sharedKeys) {
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return { valid: false };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  } else if (aType === ZodParsedType.array && bType === ZodParsedType.array) {
    if (a.length !== b.length) {
      return { valid: false };
    }
    const newArray = [];
    for (let index = 0; index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return { valid: false };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  } else if (aType === ZodParsedType.date && bType === ZodParsedType.date && +a === +b) {
    return { valid: true, data: a };
  } else {
    return { valid: false };
  }
}
var ZodIntersection = class extends ZodType {
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    const handleParsed = (parsedLeft, parsedRight) => {
      if (isAborted(parsedLeft) || isAborted(parsedRight)) {
        return INVALID;
      }
      const merged = mergeValues(parsedLeft.value, parsedRight.value);
      if (!merged.valid) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.invalid_intersection_types
        });
        return INVALID;
      }
      if (isDirty(parsedLeft) || isDirty(parsedRight)) {
        status.dirty();
      }
      return { status: status.value, value: merged.data };
    };
    if (ctx.common.async) {
      return Promise.all([
        this._def.left._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        }),
        this._def.right._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        })
      ]).then(([left, right]) => handleParsed(left, right));
    } else {
      return handleParsed(this._def.left._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      }), this._def.right._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      }));
    }
  }
};
ZodIntersection.create = (left, right, params) => {
  return new ZodIntersection({
    left,
    right,
    typeName: ZodFirstPartyTypeKind.ZodIntersection,
    ...processCreateParams(params)
  });
};
var ZodTuple = class _ZodTuple extends ZodType {
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.array) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.array,
        received: ctx.parsedType
      });
      return INVALID;
    }
    if (ctx.data.length < this._def.items.length) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.too_small,
        minimum: this._def.items.length,
        inclusive: true,
        exact: false,
        type: "array"
      });
      return INVALID;
    }
    const rest = this._def.rest;
    if (!rest && ctx.data.length > this._def.items.length) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.too_big,
        maximum: this._def.items.length,
        inclusive: true,
        exact: false,
        type: "array"
      });
      status.dirty();
    }
    const items = [...ctx.data].map((item, itemIndex) => {
      const schema = this._def.items[itemIndex] || this._def.rest;
      if (!schema)
        return null;
      return schema._parse(new ParseInputLazyPath(ctx, item, ctx.path, itemIndex));
    }).filter((x) => !!x);
    if (ctx.common.async) {
      return Promise.all(items).then((results) => {
        return ParseStatus.mergeArray(status, results);
      });
    } else {
      return ParseStatus.mergeArray(status, items);
    }
  }
  get items() {
    return this._def.items;
  }
  rest(rest) {
    return new _ZodTuple({
      ...this._def,
      rest
    });
  }
};
ZodTuple.create = (schemas, params) => {
  if (!Array.isArray(schemas)) {
    throw new Error("You must pass an array of schemas to z.tuple([ ... ])");
  }
  return new ZodTuple({
    items: schemas,
    typeName: ZodFirstPartyTypeKind.ZodTuple,
    rest: null,
    ...processCreateParams(params)
  });
};
var ZodRecord = class _ZodRecord extends ZodType {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.object) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const pairs = [];
    const keyType = this._def.keyType;
    const valueType = this._def.valueType;
    for (const key in ctx.data) {
      pairs.push({
        key: keyType._parse(new ParseInputLazyPath(ctx, key, ctx.path, key)),
        value: valueType._parse(new ParseInputLazyPath(ctx, ctx.data[key], ctx.path, key)),
        alwaysSet: key in ctx.data
      });
    }
    if (ctx.common.async) {
      return ParseStatus.mergeObjectAsync(status, pairs);
    } else {
      return ParseStatus.mergeObjectSync(status, pairs);
    }
  }
  get element() {
    return this._def.valueType;
  }
  static create(first, second, third) {
    if (second instanceof ZodType) {
      return new _ZodRecord({
        keyType: first,
        valueType: second,
        typeName: ZodFirstPartyTypeKind.ZodRecord,
        ...processCreateParams(third)
      });
    }
    return new _ZodRecord({
      keyType: ZodString.create(),
      valueType: first,
      typeName: ZodFirstPartyTypeKind.ZodRecord,
      ...processCreateParams(second)
    });
  }
};
var ZodMap = class extends ZodType {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.map) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.map,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const keyType = this._def.keyType;
    const valueType = this._def.valueType;
    const pairs = [...ctx.data.entries()].map(([key, value], index) => {
      return {
        key: keyType._parse(new ParseInputLazyPath(ctx, key, ctx.path, [index, "key"])),
        value: valueType._parse(new ParseInputLazyPath(ctx, value, ctx.path, [index, "value"]))
      };
    });
    if (ctx.common.async) {
      const finalMap = /* @__PURE__ */ new Map();
      return Promise.resolve().then(async () => {
        for (const pair of pairs) {
          const key = await pair.key;
          const value = await pair.value;
          if (key.status === "aborted" || value.status === "aborted") {
            return INVALID;
          }
          if (key.status === "dirty" || value.status === "dirty") {
            status.dirty();
          }
          finalMap.set(key.value, value.value);
        }
        return { status: status.value, value: finalMap };
      });
    } else {
      const finalMap = /* @__PURE__ */ new Map();
      for (const pair of pairs) {
        const key = pair.key;
        const value = pair.value;
        if (key.status === "aborted" || value.status === "aborted") {
          return INVALID;
        }
        if (key.status === "dirty" || value.status === "dirty") {
          status.dirty();
        }
        finalMap.set(key.value, value.value);
      }
      return { status: status.value, value: finalMap };
    }
  }
};
ZodMap.create = (keyType, valueType, params) => {
  return new ZodMap({
    valueType,
    keyType,
    typeName: ZodFirstPartyTypeKind.ZodMap,
    ...processCreateParams(params)
  });
};
var ZodSet = class _ZodSet extends ZodType {
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.set) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.set,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const def = this._def;
    if (def.minSize !== null) {
      if (ctx.data.size < def.minSize.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_small,
          minimum: def.minSize.value,
          type: "set",
          inclusive: true,
          exact: false,
          message: def.minSize.message
        });
        status.dirty();
      }
    }
    if (def.maxSize !== null) {
      if (ctx.data.size > def.maxSize.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_big,
          maximum: def.maxSize.value,
          type: "set",
          inclusive: true,
          exact: false,
          message: def.maxSize.message
        });
        status.dirty();
      }
    }
    const valueType = this._def.valueType;
    function finalizeSet(elements2) {
      const parsedSet = /* @__PURE__ */ new Set();
      for (const element of elements2) {
        if (element.status === "aborted")
          return INVALID;
        if (element.status === "dirty")
          status.dirty();
        parsedSet.add(element.value);
      }
      return { status: status.value, value: parsedSet };
    }
    const elements = [...ctx.data.values()].map((item, i) => valueType._parse(new ParseInputLazyPath(ctx, item, ctx.path, i)));
    if (ctx.common.async) {
      return Promise.all(elements).then((elements2) => finalizeSet(elements2));
    } else {
      return finalizeSet(elements);
    }
  }
  min(minSize, message) {
    return new _ZodSet({
      ...this._def,
      minSize: { value: minSize, message: errorUtil.toString(message) }
    });
  }
  max(maxSize, message) {
    return new _ZodSet({
      ...this._def,
      maxSize: { value: maxSize, message: errorUtil.toString(message) }
    });
  }
  size(size, message) {
    return this.min(size, message).max(size, message);
  }
  nonempty(message) {
    return this.min(1, message);
  }
};
ZodSet.create = (valueType, params) => {
  return new ZodSet({
    valueType,
    minSize: null,
    maxSize: null,
    typeName: ZodFirstPartyTypeKind.ZodSet,
    ...processCreateParams(params)
  });
};
var ZodFunction = class _ZodFunction extends ZodType {
  constructor() {
    super(...arguments);
    this.validate = this.implement;
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.function) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.function,
        received: ctx.parsedType
      });
      return INVALID;
    }
    function makeArgsIssue(args, error) {
      return makeIssue({
        data: args,
        path: ctx.path,
        errorMaps: [ctx.common.contextualErrorMap, ctx.schemaErrorMap, getErrorMap(), en_default].filter((x) => !!x),
        issueData: {
          code: ZodIssueCode.invalid_arguments,
          argumentsError: error
        }
      });
    }
    function makeReturnsIssue(returns, error) {
      return makeIssue({
        data: returns,
        path: ctx.path,
        errorMaps: [ctx.common.contextualErrorMap, ctx.schemaErrorMap, getErrorMap(), en_default].filter((x) => !!x),
        issueData: {
          code: ZodIssueCode.invalid_return_type,
          returnTypeError: error
        }
      });
    }
    const params = { errorMap: ctx.common.contextualErrorMap };
    const fn = ctx.data;
    if (this._def.returns instanceof ZodPromise) {
      const me = this;
      return OK(async function(...args) {
        const error = new ZodError([]);
        const parsedArgs = await me._def.args.parseAsync(args, params).catch((e) => {
          error.addIssue(makeArgsIssue(args, e));
          throw error;
        });
        const result = await Reflect.apply(fn, this, parsedArgs);
        const parsedReturns = await me._def.returns._def.type.parseAsync(result, params).catch((e) => {
          error.addIssue(makeReturnsIssue(result, e));
          throw error;
        });
        return parsedReturns;
      });
    } else {
      const me = this;
      return OK(function(...args) {
        const parsedArgs = me._def.args.safeParse(args, params);
        if (!parsedArgs.success) {
          throw new ZodError([makeArgsIssue(args, parsedArgs.error)]);
        }
        const result = Reflect.apply(fn, this, parsedArgs.data);
        const parsedReturns = me._def.returns.safeParse(result, params);
        if (!parsedReturns.success) {
          throw new ZodError([makeReturnsIssue(result, parsedReturns.error)]);
        }
        return parsedReturns.data;
      });
    }
  }
  parameters() {
    return this._def.args;
  }
  returnType() {
    return this._def.returns;
  }
  args(...items) {
    return new _ZodFunction({
      ...this._def,
      args: ZodTuple.create(items).rest(ZodUnknown.create())
    });
  }
  returns(returnType) {
    return new _ZodFunction({
      ...this._def,
      returns: returnType
    });
  }
  implement(func) {
    const validatedFunc = this.parse(func);
    return validatedFunc;
  }
  strictImplement(func) {
    const validatedFunc = this.parse(func);
    return validatedFunc;
  }
  static create(args, returns, params) {
    return new _ZodFunction({
      args: args ? args : ZodTuple.create([]).rest(ZodUnknown.create()),
      returns: returns || ZodUnknown.create(),
      typeName: ZodFirstPartyTypeKind.ZodFunction,
      ...processCreateParams(params)
    });
  }
};
var ZodLazy = class extends ZodType {
  get schema() {
    return this._def.getter();
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const lazySchema = this._def.getter();
    return lazySchema._parse({ data: ctx.data, path: ctx.path, parent: ctx });
  }
};
ZodLazy.create = (getter, params) => {
  return new ZodLazy({
    getter,
    typeName: ZodFirstPartyTypeKind.ZodLazy,
    ...processCreateParams(params)
  });
};
var ZodLiteral = class extends ZodType {
  _parse(input) {
    if (input.data !== this._def.value) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_literal,
        expected: this._def.value
      });
      return INVALID;
    }
    return { status: "valid", value: input.data };
  }
  get value() {
    return this._def.value;
  }
};
ZodLiteral.create = (value, params) => {
  return new ZodLiteral({
    value,
    typeName: ZodFirstPartyTypeKind.ZodLiteral,
    ...processCreateParams(params)
  });
};
function createZodEnum(values, params) {
  return new ZodEnum({
    values,
    typeName: ZodFirstPartyTypeKind.ZodEnum,
    ...processCreateParams(params)
  });
}
var ZodEnum = class _ZodEnum extends ZodType {
  _parse(input) {
    if (typeof input.data !== "string") {
      const ctx = this._getOrReturnCtx(input);
      const expectedValues = this._def.values;
      addIssueToContext(ctx, {
        expected: util.joinValues(expectedValues),
        received: ctx.parsedType,
        code: ZodIssueCode.invalid_type
      });
      return INVALID;
    }
    if (!this._cache) {
      this._cache = new Set(this._def.values);
    }
    if (!this._cache.has(input.data)) {
      const ctx = this._getOrReturnCtx(input);
      const expectedValues = this._def.values;
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_enum_value,
        options: expectedValues
      });
      return INVALID;
    }
    return OK(input.data);
  }
  get options() {
    return this._def.values;
  }
  get enum() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  get Values() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  get Enum() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  extract(values, newDef = this._def) {
    return _ZodEnum.create(values, {
      ...this._def,
      ...newDef
    });
  }
  exclude(values, newDef = this._def) {
    return _ZodEnum.create(this.options.filter((opt) => !values.includes(opt)), {
      ...this._def,
      ...newDef
    });
  }
};
ZodEnum.create = createZodEnum;
var ZodNativeEnum = class extends ZodType {
  _parse(input) {
    const nativeEnumValues = util.getValidEnumValues(this._def.values);
    const ctx = this._getOrReturnCtx(input);
    if (ctx.parsedType !== ZodParsedType.string && ctx.parsedType !== ZodParsedType.number) {
      const expectedValues = util.objectValues(nativeEnumValues);
      addIssueToContext(ctx, {
        expected: util.joinValues(expectedValues),
        received: ctx.parsedType,
        code: ZodIssueCode.invalid_type
      });
      return INVALID;
    }
    if (!this._cache) {
      this._cache = new Set(util.getValidEnumValues(this._def.values));
    }
    if (!this._cache.has(input.data)) {
      const expectedValues = util.objectValues(nativeEnumValues);
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_enum_value,
        options: expectedValues
      });
      return INVALID;
    }
    return OK(input.data);
  }
  get enum() {
    return this._def.values;
  }
};
ZodNativeEnum.create = (values, params) => {
  return new ZodNativeEnum({
    values,
    typeName: ZodFirstPartyTypeKind.ZodNativeEnum,
    ...processCreateParams(params)
  });
};
var ZodPromise = class extends ZodType {
  unwrap() {
    return this._def.type;
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.promise && ctx.common.async === false) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.promise,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const promisified = ctx.parsedType === ZodParsedType.promise ? ctx.data : Promise.resolve(ctx.data);
    return OK(promisified.then((data) => {
      return this._def.type.parseAsync(data, {
        path: ctx.path,
        errorMap: ctx.common.contextualErrorMap
      });
    }));
  }
};
ZodPromise.create = (schema, params) => {
  return new ZodPromise({
    type: schema,
    typeName: ZodFirstPartyTypeKind.ZodPromise,
    ...processCreateParams(params)
  });
};
var ZodEffects = class extends ZodType {
  innerType() {
    return this._def.schema;
  }
  sourceType() {
    return this._def.schema._def.typeName === ZodFirstPartyTypeKind.ZodEffects ? this._def.schema.sourceType() : this._def.schema;
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    const effect = this._def.effect || null;
    const checkCtx = {
      addIssue: (arg) => {
        addIssueToContext(ctx, arg);
        if (arg.fatal) {
          status.abort();
        } else {
          status.dirty();
        }
      },
      get path() {
        return ctx.path;
      }
    };
    checkCtx.addIssue = checkCtx.addIssue.bind(checkCtx);
    if (effect.type === "preprocess") {
      const processed = effect.transform(ctx.data, checkCtx);
      if (ctx.common.async) {
        return Promise.resolve(processed).then(async (processed2) => {
          if (status.value === "aborted")
            return INVALID;
          const result = await this._def.schema._parseAsync({
            data: processed2,
            path: ctx.path,
            parent: ctx
          });
          if (result.status === "aborted")
            return INVALID;
          if (result.status === "dirty")
            return DIRTY(result.value);
          if (status.value === "dirty")
            return DIRTY(result.value);
          return result;
        });
      } else {
        if (status.value === "aborted")
          return INVALID;
        const result = this._def.schema._parseSync({
          data: processed,
          path: ctx.path,
          parent: ctx
        });
        if (result.status === "aborted")
          return INVALID;
        if (result.status === "dirty")
          return DIRTY(result.value);
        if (status.value === "dirty")
          return DIRTY(result.value);
        return result;
      }
    }
    if (effect.type === "refinement") {
      const executeRefinement = (acc) => {
        const result = effect.refinement(acc, checkCtx);
        if (ctx.common.async) {
          return Promise.resolve(result);
        }
        if (result instanceof Promise) {
          throw new Error("Async refinement encountered during synchronous parse operation. Use .parseAsync instead.");
        }
        return acc;
      };
      if (ctx.common.async === false) {
        const inner = this._def.schema._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (inner.status === "aborted")
          return INVALID;
        if (inner.status === "dirty")
          status.dirty();
        executeRefinement(inner.value);
        return { status: status.value, value: inner.value };
      } else {
        return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((inner) => {
          if (inner.status === "aborted")
            return INVALID;
          if (inner.status === "dirty")
            status.dirty();
          return executeRefinement(inner.value).then(() => {
            return { status: status.value, value: inner.value };
          });
        });
      }
    }
    if (effect.type === "transform") {
      if (ctx.common.async === false) {
        const base = this._def.schema._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (!isValid(base))
          return INVALID;
        const result = effect.transform(base.value, checkCtx);
        if (result instanceof Promise) {
          throw new Error(`Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.`);
        }
        return { status: status.value, value: result };
      } else {
        return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((base) => {
          if (!isValid(base))
            return INVALID;
          return Promise.resolve(effect.transform(base.value, checkCtx)).then((result) => ({
            status: status.value,
            value: result
          }));
        });
      }
    }
    util.assertNever(effect);
  }
};
ZodEffects.create = (schema, effect, params) => {
  return new ZodEffects({
    schema,
    typeName: ZodFirstPartyTypeKind.ZodEffects,
    effect,
    ...processCreateParams(params)
  });
};
ZodEffects.createWithPreprocess = (preprocess, schema, params) => {
  return new ZodEffects({
    schema,
    effect: { type: "preprocess", transform: preprocess },
    typeName: ZodFirstPartyTypeKind.ZodEffects,
    ...processCreateParams(params)
  });
};
var ZodOptional = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType === ZodParsedType.undefined) {
      return OK(void 0);
    }
    return this._def.innerType._parse(input);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodOptional.create = (type, params) => {
  return new ZodOptional({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodOptional,
    ...processCreateParams(params)
  });
};
var ZodNullable = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType === ZodParsedType.null) {
      return OK(null);
    }
    return this._def.innerType._parse(input);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodNullable.create = (type, params) => {
  return new ZodNullable({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodNullable,
    ...processCreateParams(params)
  });
};
var ZodDefault = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    let data = ctx.data;
    if (ctx.parsedType === ZodParsedType.undefined) {
      data = this._def.defaultValue();
    }
    return this._def.innerType._parse({
      data,
      path: ctx.path,
      parent: ctx
    });
  }
  removeDefault() {
    return this._def.innerType;
  }
};
ZodDefault.create = (type, params) => {
  return new ZodDefault({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodDefault,
    defaultValue: typeof params.default === "function" ? params.default : () => params.default,
    ...processCreateParams(params)
  });
};
var ZodCatch = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const newCtx = {
      ...ctx,
      common: {
        ...ctx.common,
        issues: []
      }
    };
    const result = this._def.innerType._parse({
      data: newCtx.data,
      path: newCtx.path,
      parent: {
        ...newCtx
      }
    });
    if (isAsync(result)) {
      return result.then((result2) => {
        return {
          status: "valid",
          value: result2.status === "valid" ? result2.value : this._def.catchValue({
            get error() {
              return new ZodError(newCtx.common.issues);
            },
            input: newCtx.data
          })
        };
      });
    } else {
      return {
        status: "valid",
        value: result.status === "valid" ? result.value : this._def.catchValue({
          get error() {
            return new ZodError(newCtx.common.issues);
          },
          input: newCtx.data
        })
      };
    }
  }
  removeCatch() {
    return this._def.innerType;
  }
};
ZodCatch.create = (type, params) => {
  return new ZodCatch({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodCatch,
    catchValue: typeof params.catch === "function" ? params.catch : () => params.catch,
    ...processCreateParams(params)
  });
};
var ZodNaN = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.nan) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.nan,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return { status: "valid", value: input.data };
  }
};
ZodNaN.create = (params) => {
  return new ZodNaN({
    typeName: ZodFirstPartyTypeKind.ZodNaN,
    ...processCreateParams(params)
  });
};
var BRAND = /* @__PURE__ */ Symbol("zod_brand");
var ZodBranded = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const data = ctx.data;
    return this._def.type._parse({
      data,
      path: ctx.path,
      parent: ctx
    });
  }
  unwrap() {
    return this._def.type;
  }
};
var ZodPipeline = class _ZodPipeline extends ZodType {
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.common.async) {
      const handleAsync = async () => {
        const inResult = await this._def.in._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (inResult.status === "aborted")
          return INVALID;
        if (inResult.status === "dirty") {
          status.dirty();
          return DIRTY(inResult.value);
        } else {
          return this._def.out._parseAsync({
            data: inResult.value,
            path: ctx.path,
            parent: ctx
          });
        }
      };
      return handleAsync();
    } else {
      const inResult = this._def.in._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
      if (inResult.status === "aborted")
        return INVALID;
      if (inResult.status === "dirty") {
        status.dirty();
        return {
          status: "dirty",
          value: inResult.value
        };
      } else {
        return this._def.out._parseSync({
          data: inResult.value,
          path: ctx.path,
          parent: ctx
        });
      }
    }
  }
  static create(a, b) {
    return new _ZodPipeline({
      in: a,
      out: b,
      typeName: ZodFirstPartyTypeKind.ZodPipeline
    });
  }
};
var ZodReadonly = class extends ZodType {
  _parse(input) {
    const result = this._def.innerType._parse(input);
    const freeze = (data) => {
      if (isValid(data)) {
        data.value = Object.freeze(data.value);
      }
      return data;
    };
    return isAsync(result) ? result.then((data) => freeze(data)) : freeze(result);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodReadonly.create = (type, params) => {
  return new ZodReadonly({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodReadonly,
    ...processCreateParams(params)
  });
};
function cleanParams(params, data) {
  const p = typeof params === "function" ? params(data) : typeof params === "string" ? { message: params } : params;
  const p2 = typeof p === "string" ? { message: p } : p;
  return p2;
}
function custom(check, _params = {}, fatal) {
  if (check)
    return ZodAny.create().superRefine((data, ctx) => {
      const r = check(data);
      if (r instanceof Promise) {
        return r.then((r2) => {
          if (!r2) {
            const params = cleanParams(_params, data);
            const _fatal = params.fatal ?? fatal ?? true;
            ctx.addIssue({ code: "custom", ...params, fatal: _fatal });
          }
        });
      }
      if (!r) {
        const params = cleanParams(_params, data);
        const _fatal = params.fatal ?? fatal ?? true;
        ctx.addIssue({ code: "custom", ...params, fatal: _fatal });
      }
      return;
    });
  return ZodAny.create();
}
var late = {
  object: ZodObject.lazycreate
};
var ZodFirstPartyTypeKind;
(function(ZodFirstPartyTypeKind2) {
  ZodFirstPartyTypeKind2["ZodString"] = "ZodString";
  ZodFirstPartyTypeKind2["ZodNumber"] = "ZodNumber";
  ZodFirstPartyTypeKind2["ZodNaN"] = "ZodNaN";
  ZodFirstPartyTypeKind2["ZodBigInt"] = "ZodBigInt";
  ZodFirstPartyTypeKind2["ZodBoolean"] = "ZodBoolean";
  ZodFirstPartyTypeKind2["ZodDate"] = "ZodDate";
  ZodFirstPartyTypeKind2["ZodSymbol"] = "ZodSymbol";
  ZodFirstPartyTypeKind2["ZodUndefined"] = "ZodUndefined";
  ZodFirstPartyTypeKind2["ZodNull"] = "ZodNull";
  ZodFirstPartyTypeKind2["ZodAny"] = "ZodAny";
  ZodFirstPartyTypeKind2["ZodUnknown"] = "ZodUnknown";
  ZodFirstPartyTypeKind2["ZodNever"] = "ZodNever";
  ZodFirstPartyTypeKind2["ZodVoid"] = "ZodVoid";
  ZodFirstPartyTypeKind2["ZodArray"] = "ZodArray";
  ZodFirstPartyTypeKind2["ZodObject"] = "ZodObject";
  ZodFirstPartyTypeKind2["ZodUnion"] = "ZodUnion";
  ZodFirstPartyTypeKind2["ZodDiscriminatedUnion"] = "ZodDiscriminatedUnion";
  ZodFirstPartyTypeKind2["ZodIntersection"] = "ZodIntersection";
  ZodFirstPartyTypeKind2["ZodTuple"] = "ZodTuple";
  ZodFirstPartyTypeKind2["ZodRecord"] = "ZodRecord";
  ZodFirstPartyTypeKind2["ZodMap"] = "ZodMap";
  ZodFirstPartyTypeKind2["ZodSet"] = "ZodSet";
  ZodFirstPartyTypeKind2["ZodFunction"] = "ZodFunction";
  ZodFirstPartyTypeKind2["ZodLazy"] = "ZodLazy";
  ZodFirstPartyTypeKind2["ZodLiteral"] = "ZodLiteral";
  ZodFirstPartyTypeKind2["ZodEnum"] = "ZodEnum";
  ZodFirstPartyTypeKind2["ZodEffects"] = "ZodEffects";
  ZodFirstPartyTypeKind2["ZodNativeEnum"] = "ZodNativeEnum";
  ZodFirstPartyTypeKind2["ZodOptional"] = "ZodOptional";
  ZodFirstPartyTypeKind2["ZodNullable"] = "ZodNullable";
  ZodFirstPartyTypeKind2["ZodDefault"] = "ZodDefault";
  ZodFirstPartyTypeKind2["ZodCatch"] = "ZodCatch";
  ZodFirstPartyTypeKind2["ZodPromise"] = "ZodPromise";
  ZodFirstPartyTypeKind2["ZodBranded"] = "ZodBranded";
  ZodFirstPartyTypeKind2["ZodPipeline"] = "ZodPipeline";
  ZodFirstPartyTypeKind2["ZodReadonly"] = "ZodReadonly";
})(ZodFirstPartyTypeKind || (ZodFirstPartyTypeKind = {}));
var instanceOfType = (cls, params = {
  message: `Input not instance of ${cls.name}`
}) => custom((data) => data instanceof cls, params);
var stringType = ZodString.create;
var numberType = ZodNumber.create;
var nanType = ZodNaN.create;
var bigIntType = ZodBigInt.create;
var booleanType = ZodBoolean.create;
var dateType = ZodDate.create;
var symbolType = ZodSymbol.create;
var undefinedType = ZodUndefined.create;
var nullType = ZodNull.create;
var anyType = ZodAny.create;
var unknownType = ZodUnknown.create;
var neverType = ZodNever.create;
var voidType = ZodVoid.create;
var arrayType = ZodArray.create;
var objectType = ZodObject.create;
var strictObjectType = ZodObject.strictCreate;
var unionType = ZodUnion.create;
var discriminatedUnionType = ZodDiscriminatedUnion.create;
var intersectionType = ZodIntersection.create;
var tupleType = ZodTuple.create;
var recordType = ZodRecord.create;
var mapType = ZodMap.create;
var setType = ZodSet.create;
var functionType = ZodFunction.create;
var lazyType = ZodLazy.create;
var literalType = ZodLiteral.create;
var enumType = ZodEnum.create;
var nativeEnumType = ZodNativeEnum.create;
var promiseType = ZodPromise.create;
var effectsType = ZodEffects.create;
var optionalType = ZodOptional.create;
var nullableType = ZodNullable.create;
var preprocessType = ZodEffects.createWithPreprocess;
var pipelineType = ZodPipeline.create;
var ostring = () => stringType().optional();
var onumber = () => numberType().optional();
var oboolean = () => booleanType().optional();
var coerce = {
  string: ((arg) => ZodString.create({ ...arg, coerce: true })),
  number: ((arg) => ZodNumber.create({ ...arg, coerce: true })),
  boolean: ((arg) => ZodBoolean.create({
    ...arg,
    coerce: true
  })),
  bigint: ((arg) => ZodBigInt.create({ ...arg, coerce: true })),
  date: ((arg) => ZodDate.create({ ...arg, coerce: true }))
};
var NEVER = INVALID;

// packages/core/dist/types.js
var planAudienceSchema = external_exports.enum(["buyer", "vendor"]);
var planLimitsSchema = external_exports.object({
  requestsPerMonth: external_exports.number().int().nonnegative().optional(),
  vendorsPerRequest: external_exports.number().int().positive().optional(),
  relayedMessages: external_exports.number().int().nonnegative().optional(),
  aiSuggestions: external_exports.number().int().nonnegative().optional(),
  standingAlerts: external_exports.number().int().nonnegative().optional(),
  whatsappEnabled: external_exports.boolean().optional(),
  bookingFeeWaived: external_exports.boolean().optional(),
  leadAlertsPerMonth: external_exports.number().int().nonnegative().optional(),
  chatMessages: external_exports.number().int().nonnegative().optional(),
  /** Max service coverage rows a vendor may save on their profile. */
  maxServiceAreas: external_exports.number().int().positive().optional(),
  /** Preferred plan-cap name for coverage rows (Prompt 42). */
  maxCoverageLocations: external_exports.number().int().positive().optional(),
  /** Whether the vendor may select statewide cover (All of State). */
  allowStatewide: external_exports.boolean().optional(),
  /** Max distinct states in a vendor coverage set. */
  maxStates: external_exports.number().int().positive().optional(),
  /** Voice notes from WhatsApp may go into a chat or a request. */
  voiceNotes: external_exports.boolean().optional(),
  /** Chat photos each month. Absent on a paid plan: only the message allowance counts. */
  photosPerMonth: external_exports.number().int().nonnegative().optional(),
  /** How many messages each counts as on this plan, instead of the general setting. */
  textWeight: external_exports.number().int().positive().optional(),
  photoWeight: external_exports.number().int().positive().optional(),
  voiceWeight: external_exports.number().int().positive().optional()
}).strict();
var planFeaturesSchema = external_exports.object({
  label: external_exports.string(),
  summary: external_exports.string(),
  enabled: external_exports.boolean().default(true),
  /** Starter (and later plans) may enable Autopilot negotiation. */
  autopilotEnabled: external_exports.boolean().optional().default(false)
}).strict();
var planDefinitionSchema = external_exports.object({
  id: external_exports.string().min(1),
  slug: external_exports.string().min(1),
  audience: planAudienceSchema,
  name: external_exports.string().min(1),
  /** Placeholder price in kobo; editable via admin later. */
  priceMinor: external_exports.number().int().nonnegative(),
  periodDays: external_exports.number().int().positive(),
  currency: external_exports.literal("NGN"),
  limits: planLimitsSchema,
  features: planFeaturesSchema,
  disabled: external_exports.boolean().default(false)
}).strict();
var entitlementActionSchema = external_exports.enum([
  "start_request",
  "contact_vendors",
  "relay_message",
  "ai_suggestion",
  "send_whatsapp",
  "select_service_area"
]);
var usageEventTypeSchema = external_exports.enum([
  "ai_tokens",
  "ai_call",
  "wa_service",
  "wa_utility",
  "wa_template",
  "sms",
  "stt",
  "stt_minute",
  "places",
  "push",
  "email",
  "request",
  "vendor_contact",
  "relay_message",
  "ai_suggestion",
  "assist_suggestion",
  "autopilot_session",
  "lead_alert",
  "chat_message"
]);

// packages/core/dist/plans.js
var PLAN_CATALOGUE = [
  planDefinitionSchema.parse({
    id: "plan_buyer_free",
    slug: "buyer_free",
    audience: "buyer",
    name: "Free",
    priceMinor: 0,
    periodDays: 30,
    currency: "NGN",
    limits: {
      requestsPerMonth: 2,
      vendorsPerRequest: 4,
      relayedMessages: 30,
      aiSuggestions: 10,
      standingAlerts: 1,
      whatsappEnabled: false,
      bookingFeeWaived: false
    },
    features: {
      label: "Buyer Free",
      summary: "Try AskAlert with a small monthly allowance.",
      enabled: true
    },
    disabled: false
  }),
  planDefinitionSchema.parse({
    id: "plan_buyer_starter",
    slug: "buyer_starter",
    audience: "buyer",
    name: "Starter",
    priceMinor: 3e5,
    periodDays: 30,
    currency: "NGN",
    limits: {
      requestsPerMonth: 6,
      vendorsPerRequest: 8,
      relayedMessages: 150,
      aiSuggestions: 60,
      standingAlerts: 3,
      whatsappEnabled: true,
      bookingFeeWaived: true
    },
    features: {
      label: "Buyer Starter",
      summary: "More asks, WhatsApp chat, booking fee waived.",
      enabled: true,
      autopilotEnabled: true
    },
    disabled: false
  }),
  planDefinitionSchema.parse({
    id: "plan_vendor_free",
    slug: "vendor_free",
    audience: "vendor",
    name: "Vendor Free",
    priceMinor: 0,
    periodDays: 30,
    currency: "NGN",
    limits: {
      leadAlertsPerMonth: 20,
      chatMessages: 60,
      whatsappEnabled: true,
      maxServiceAreas: 3,
      maxCoverageLocations: 3,
      allowStatewide: false,
      maxStates: 1
    },
    features: {
      label: "Vendor Free",
      summary: "Lead alerts with digest fallback. Earn more after paid bookings.",
      enabled: true
    },
    disabled: false
  }),
  planDefinitionSchema.parse({
    id: "plan_vendor_pro",
    slug: "vendor_pro",
    audience: "vendor",
    name: "Vendor Pro",
    priceMinor: 0,
    periodDays: 30,
    currency: "NGN",
    limits: {
      leadAlertsPerMonth: 1e4,
      chatMessages: 1e4,
      whatsappEnabled: true,
      maxServiceAreas: 15,
      maxCoverageLocations: 15,
      allowStatewide: true,
      maxStates: 3
    },
    features: {
      label: "Vendor Pro",
      summary: "Unlimited lead alerts, priority matching, more coverage.",
      enabled: true
    },
    disabled: false
  })
];
function listPlans(includeDisabled = false) {
  return PLAN_CATALOGUE.filter((plan) => includeDisabled || !plan.disabled);
}
function getPlanById(planId) {
  return PLAN_CATALOGUE.find((plan) => plan.id === planId);
}
function defaultPlanForAudience(audience) {
  const plan = listPlans().find((item) => item.audience === audience && item.priceMinor === 0);
  if (!plan) {
    throw new Error(`No free plan configured for ${audience}`);
  }
  return plan;
}

// packages/core/dist/entitlements.js
function ratioUsed(used, limit) {
  if (limit <= 0) {
    return used > 0 ? 1 : 0;
  }
  return used / limit;
}
function decideAgainstLimit(options) {
  const { used, limit, units, blockReason, warnReason, nextStep } = options;
  const after = used + units;
  if (after > limit) {
    return {
      outcome: "block",
      remaining: Math.max(0, limit - used),
      limit,
      reason: blockReason,
      nextStep
    };
  }
  const usedRatio = ratioUsed(after, limit);
  if (usedRatio >= 0.8) {
    return {
      outcome: "warn_at_80",
      remaining: Math.max(0, limit - after),
      limit,
      reason: warnReason,
      nextStep
    };
  }
  return {
    outcome: "allow",
    remaining: Math.max(0, limit - after),
    limit
  };
}
function isSubscriptionActive(state, now = /* @__PURE__ */ new Date()) {
  if (state.status !== "active") {
    return false;
  }
  if (!state.endsAt) {
    return true;
  }
  const ends = Date.parse(state.endsAt);
  if (Number.isNaN(ends)) {
    return false;
  }
  return ends > now.getTime();
}
function getActivePlan(state, now = /* @__PURE__ */ new Date()) {
  if (!isSubscriptionActive(state, now) && !(state.limits && state.status === "active")) {
    return null;
  }
  const known = getPlanById(state.planId);
  if (!state.limits) {
    return known ?? null;
  }
  return { ...known ?? { ...defaultPlanForAudience(state.audience), id: state.planId }, limits: state.limits };
}
function checkEntitlement(state, action, context = {}) {
  const now = context.now ?? /* @__PURE__ */ new Date();
  const plan = getActivePlan(state, now);
  if (!plan) {
    return {
      outcome: "block",
      remaining: 0,
      limit: 0,
      reason: "Your plan period has ended.",
      nextStep: "Renew Free or get Starter to keep asking."
    };
  }
  const limits = plan.limits;
  const topUp = plan.audience === "buyer" ? "Top up or get Starter." : "Wait for next month or earn more lead alerts.";
  switch (action) {
    case "start_request": {
      const limit = limits.requestsPerMonth ?? 0;
      return decideAgainstLimit({
        used: state.usage.requests,
        limit,
        units: 1,
        blockReason: "You have used all requests for this month.",
        warnReason: "You are close to your monthly request limit.",
        nextStep: topUp
      });
    }
    case "contact_vendors": {
      const limit = limits.vendorsPerRequest ?? 0;
      const vendors = context.vendorsOnRequest ?? state.usage.vendorContacts;
      return decideAgainstLimit({
        used: vendors,
        limit,
        units: 1,
        blockReason: "This request already has the maximum number of vendors.",
        warnReason: "You are near the vendor limit for this request.",
        nextStep: "Upgrade to Starter for more vendors per ask."
      });
    }
    case "relay_message": {
      const limit = limits.relayedMessages ?? limits.chatMessages ?? 0;
      const used = plan.audience === "vendor" ? state.usage.chatMessages : state.usage.relayedMessages;
      return decideAgainstLimit({
        used,
        limit,
        units: 1,
        blockReason: "You have used all chat messages for this month.",
        warnReason: "You are close to your chat message limit.",
        nextStep: topUp
      });
    }
    case "ai_suggestion": {
      const limit = limits.aiSuggestions ?? 0;
      return decideAgainstLimit({
        used: state.usage.aiSuggestions,
        limit,
        units: 1,
        blockReason: "You have used all AI suggestions for this month.",
        warnReason: "You are close to your AI suggestion limit.",
        nextStep: topUp
      });
    }
    case "send_whatsapp": {
      if (!limits.whatsappEnabled) {
        return {
          outcome: "block",
          remaining: 0,
          limit: 0,
          reason: "WhatsApp chat is not included on your plan.",
          nextStep: "Get Starter to message on WhatsApp."
        };
      }
      if (plan.audience === "vendor") {
        const limit = (limits.leadAlertsPerMonth ?? 0) + state.bonusLeadAlerts;
        return decideAgainstLimit({
          used: state.usage.leadAlerts,
          limit,
          units: 1,
          blockReason: "You have used all lead alerts for this month.",
          warnReason: "You are close to your lead alert limit.",
          nextStep: "Complete a platform-paid booking to earn more alerts."
        });
      }
      return { outcome: "allow" };
    }
    case "select_service_area": {
      const limit = limits.maxCoverageLocations ?? limits.maxServiceAreas ?? 3;
      const used = context.serviceAreaCount ?? 0;
      return decideAgainstLimit({
        used,
        limit,
        units: 1,
        blockReason: "Your plan only allows this many service locations.",
        warnReason: "You are near your service location limit.",
        nextStep: plan.audience === "vendor" ? "Upgrade to Vendor Pro for more coverage areas." : topUp
      });
    }
    default: {
      const _exhaustive = action;
      return _exhaustive;
    }
  }
}

// packages/core/dist/cost.js
var DEFAULT_UNIT_COSTS = {
  costsMinor: {
    ai_tokens: 50,
    ai_call: 200,
    ai_suggestion: 200,
    assist_suggestion: 200,
    autopilot_session: 500,
    wa_service: 350,
    wa_utility: 250,
    wa_template: 400,
    sms: 500,
    stt: 150,
    stt_minute: 150,
    places: 100,
    push: 5,
    email: 20,
    request: 0,
    vendor_contact: 0,
    relay_message: 0,
    lead_alert: 0,
    chat_message: 0
  }
};
function estimateCost(event, settings = DEFAULT_UNIT_COSTS) {
  if (!Number.isInteger(event.units) || event.units < 0) {
    throw new Error("units must be a non-negative integer.");
  }
  const unit = settings.costsMinor[event.type] ?? 0;
  if (!Number.isInteger(unit) || unit < 0) {
    throw new Error(`Unit cost for ${event.type} must be a non-negative integer (kobo).`);
  }
  return unit * event.units;
}

// packages/core/dist/notification-types.js
var notificationEventTypeSchema = external_exports.enum([
  "quotes_ready",
  "vendor_replied",
  "lead_alert",
  "booking_confirmed",
  "payment_issue",
  "reminder",
  "tip",
  "vendor_status",
  "vendor_event"
]);
var notificationPrioritySchema = external_exports.enum(["critical", "high", "normal", "low"]);
var notificationChannelSchema = external_exports.enum([
  "in_app",
  "push",
  "email",
  "whatsapp",
  "sms"
]);

// packages/core/dist/notification-router.js
var ESCALATION_DELAY_MINUTES = {
  critical: 5,
  high: 30,
  normal: 120,
  low: 24 * 60
};

// packages/core/dist/vendor-status-delivery.js
var preferencesRowSchema = external_exports.object({
  channels_by_event: external_exports.record(external_exports.string(), external_exports.array(notificationChannelSchema)).nullish(),
  quiet_hours: external_exports.object({
    startHour: external_exports.number().int().min(0).max(23),
    endHour: external_exports.number().int().min(0).max(23)
  }).nullish()
}).nullish();
var claimedVendorStatusEmailSchema = external_exports.object({
  outbox_id: external_exports.string().uuid(),
  user_id: external_exports.string().uuid(),
  // A status kind (submitted, needs_info, approved, reinstated, rejected, suspended) or a vendor event kind (new_lead, ...).
  kind: external_exports.string().regex(/^[a-z_]{1,40}$/),
  title: external_exports.string().min(1).max(200),
  body: external_exports.string().min(1).max(500),
  url: external_exports.string().max(300),
  email: external_exports.string().nullable(),
  email_verified: external_exports.boolean(),
  preferences: external_exports.unknown(),
  email_enabled: external_exports.boolean()
});

// packages/core/dist/mission-state.js
var missionStatusSchema = external_exports.enum([
  "DRAFT",
  "CLARIFYING",
  "SEARCHING",
  "OUTREACH",
  "COLLECTING",
  "RANKING",
  "AWAITING_USER",
  "BOOKED",
  "EXPIRED",
  "CANCELLED"
]);

// packages/core/dist/buyer-milestones.js
var MILESTONE_NUDGE_INTERVAL_MS = {
  shortlist_reminder: 24 * 60 * 60 * 1e3,
  nothing_yet: 2 * 60 * 60 * 1e3,
  vendors_contacted: 60 * 60 * 1e3,
  first_quote: 30 * 60 * 1e3,
  quotes_ready: 60 * 60 * 1e3,
  shortlist_ready: 60 * 60 * 1e3
};
function parseChooseButtonReply(replyId) {
  const match = /^bf:choose:([0-9a-f-]{36}):([123])(?::([0-9a-f-]{36}):(\d{1,12}))?$/i.exec(replyId.trim());
  if (!match) {
    return null;
  }
  return {
    requestId: match[1],
    choice: Number(match[2]),
    quoteId: match[3] ?? null,
    listAtSeconds: match[4] ? Number(match[4]) : null
  };
}
function parseAskQuestionButtonReply(replyId) {
  const match = /^bf:ask:([0-9a-f-]{36}):([0-9a-f-]{36})$/i.exec(replyId.trim());
  if (!match) {
    return null;
  }
  return { requestId: match[1], quoteId: match[2] };
}
function parseAssistSuggestionButtonReply(replyId) {
  const match = /^assist:(send|edit|skip):([0-9a-f-]{36})$/i.exec(replyId.trim());
  if (!match) {
    return null;
  }
  return {
    action: match[1].toLowerCase(),
    suggestionId: match[2]
  };
}

// packages/core/dist/matching.js
var rankingWeightsSchema = external_exports.object({
  price: external_exports.number().min(0).max(1),
  rating: external_exports.number().min(0).max(1),
  response_speed: external_exports.number().min(0).max(1),
  proximity: external_exports.number().min(0).max(1),
  fit: external_exports.number().min(0).max(1)
}).strict();
var vendorVerificationTierSchema = external_exports.enum(["phone", "id", "business", "trusted"]);
var vendorProfileStatusSchema = external_exports.enum([
  "draft",
  "pending_review",
  "approved",
  "rejected",
  "suspended"
]);

// packages/core/dist/outreach-limits.js
var missionCandidateStatusSchema = external_exports.enum([
  "selected",
  "contacted",
  "nudged",
  "responded",
  "ignored",
  "declined"
]);

// packages/core/dist/quote-rank.js
var offerStatusSchema = external_exports.enum(["pending", "accepted", "declined", "expired"]);
var bookingStatusSchema = external_exports.enum([
  "awaiting_payment",
  "paid",
  "cancelled",
  "completed"
]);

// packages/core/dist/simulated-vendors.js
var simulatedVendorsInputSchema = external_exports.object({
  useSimulatedVendors: external_exports.literal(true),
  missionId: external_exports.string().min(1),
  vendorProfileId: external_exports.string().uuid(),
  vendorUserId: external_exports.string().uuid(),
  budgetMinMinor: external_exports.number().int().nonnegative().optional(),
  budgetMaxMinor: external_exports.number().int().nonnegative().optional(),
  seed: external_exports.string().optional(),
  now: external_exports.date().optional()
}).strict();

// packages/core/dist/booking-copy.js
var money = (minor) => {
  const value = minor ?? 0;
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: value % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  }).format(value / 100);
};

// packages/core/dist/web-links.js
var encode = (value) => encodeURIComponent(value);
var NOTIFICATION_SETTINGS_PATH = {
  buyer: "/app/notifications/settings/",
  vendor: "/vendor/notifications/settings/"
};
var webLinks = {
  request: (requestId) => `/app/request/open/?id=${encode(requestId)}`,
  requestDone: (requestId, quoteId) => `/app/request/done/?id=${encode(requestId)}${quoteId ? `&quote=${encode(quoteId)}` : ""}`,
  requests: () => "/app/requests/",
  quote: (requestId, quoteId) => `/app/request/open/?id=${encode(requestId)}${quoteId ? `&quote=${encode(quoteId)}` : ""}`,
  booking: (bookingId) => `/app/bookings/?id=${encode(bookingId)}`,
  chat: (chatId) => `/app/chat/open/?id=${encode(chatId)}`,
  payment: (reference) => `/app/payment/return/?tx_ref=${encode(reference)}`,
  invoice: (paymentId) => `/checkout/?id=${encode(paymentId)}`,
  review: (requestId) => `/app/request/done/?id=${encode(requestId)}`,
  account: () => "/app/account/",
  plan: () => "/app/plan/",
  credits: () => "/app/credits/",
  help: () => "/app/help/",
  notificationSettings: (mode = "buyer") => NOTIFICATION_SETTINGS_PATH[mode],
  vendor: {
    home: () => "/vendor/",
    lead: (leadId) => `/vendor/leads/?lead=${encode(leadId)}`,
    leads: () => "/vendor/leads/",
    quotes: () => "/vendor/quotes/",
    booking: (bookingId) => `/vendor/bookings/detail/?id=${encode(bookingId)}`,
    bookings: () => "/vendor/bookings/",
    chat: (conversationId) => `/vendor/chat/open/?id=${encode(conversationId)}`,
    earnings: () => "/vendor/earnings/",
    payout: () => "/vendor/account/payout/",
    plan: () => "/vendor/plan/",
    credits: () => "/vendor/credits/",
    profile: () => "/vendor/profile/",
    account: () => "/vendor/account/",
    onboarding: () => "/vendor/onboarding/",
    /** There is one help page, shared by buyers and vendors. */
    help: () => "/app/help/"
  }
};
var UUID_OR_ID = "([A-Za-z0-9_-]{1,80})";
var OLD_LINK_SHAPES = [
  {
    shape: "/app/request/<id>/success",
    test: new RegExp(`^/app/request/${UUID_OR_ID}/success/?$`),
    to: (m) => webLinks.requestDone(m[1])
  },
  {
    shape: "/app/request/<id>",
    test: new RegExp(`^/app/request/(?!open/?$|done/?$)${UUID_OR_ID}/?$`),
    to: (m) => webLinks.request(m[1])
  },
  {
    shape: "/app/chat/<id>",
    test: new RegExp(`^/app/chat/(?!open/?$)${UUID_OR_ID}/?$`),
    to: (m) => webLinks.chat(m[1])
  },
  {
    // The id in this old link was a booking id, which cannot be turned into a request id without the database. The
    // database repairs stored links properly (notification_fixed_link). A link already sent lands on the request list.
    shape: "/app/requests/detail/?id=<booking>",
    test: /^\/app\/requests\/detail\/?(\?|$)/,
    to: () => webLinks.requests()
  },
  {
    shape: "/app/invoice/?id=<payment>",
    test: /^\/app\/invoice\/?\?id=([^&#]+)/,
    to: (m) => `/checkout/?id=${m[1]}`
  },
  { shape: "/app/?tab=plan", test: /^\/app\/?\?tab=plan\b/, to: () => webLinks.plan() },
  { shape: "/app/?tab=credits", test: /^\/app\/?\?tab=credits\b/, to: () => webLinks.credits() },
  { shape: "/app/?help=1", test: /^\/app\/?\?help=/, to: () => webLinks.help() },
  { shape: "/app/claims/", test: /^\/app\/claims\/?$/, to: () => "/app/disputes/" },
  { shape: "/app/chats/<id>", test: new RegExp(`^/app/chats/${UUID_OR_ID}/?$`), to: (m) => webLinks.chat(m[1]) },
  { shape: "/vendor/?tab=home", test: /^\/vendor\/?\?tab=home\b/, to: () => webLinks.vendor.home() },
  { shape: "/vendor/?tab=profile", test: /^\/vendor\/?\?tab=profile\b/, to: () => webLinks.vendor.profile() },
  { shape: "/vendor/bank-account/", test: /^\/vendor\/bank-account\/?$/, to: () => webLinks.vendor.payout() },
  { shape: "/vendor/help/", test: /^\/vendor\/help\/?$/, to: () => webLinks.help() }
];
var OLD_LINK_SHAPE_NAMES = OLD_LINK_SHAPES.map((rule) => rule.shape);

// packages/core/dist/whatsapp-user-id.js
var USER_ID = /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/;
var USER_ID_IN_TEXT = /\b[A-Z]{2}\.(?:ENT\.)?(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{10,128}\b/g;
var KEY_PREFIX = "+999";
var isWhatsAppUserId = (value) => USER_ID.test(value);
var isUsernameAccountKey = (phone) => phone.startsWith(KEY_PREFIX);
var usernameAccountKey = (userIdHash) => KEY_PREFIX + (BigInt(`0x${userIdHash.slice(0, 15)}`) % 1000000000000n).toString().padStart(12, "0");
var replaceWhatsAppUserIds = (text3, mask) => text3.replace(USER_ID_IN_TEXT, mask);

// packages/core/dist/window-copy.js
var WINDOW_COPY = {
  /** The text WhatsApp opens with. The person sends it themself. `detectWindowCode` below reads it back. */
  prefill: (code) => `Keep my AskAlert alerts on \xB7 ${code}`,
  /** The bot's answer to a used, old or wrong code. The answer to a good one is written in Admin, Settings. */
  codeExpired: "That link has expired. Open AskAlert and tap again.",
  setReply: "You're all set \u2713 AskAlert can message you here for the next 24 hours.",
  /** The bot's answer to a bare "Hi", when no chat is waiting for one. */
  hiReply: "You're set. We'll message you here.",
  card: {
    open: { title: "WhatsApp is on", button: "Top up to 24 hours" },
    ending: { title: "WhatsApp is about to switch off", button: "Keep it on" },
    closed: { title: "WhatsApp alerts are off", button: "Turn on WhatsApp alerts" }
  },
  cardText: {
    vendor: {
      open: "AskAlert can message you here about leads and jobs",
      ending: "One tap gives you a new 24 hours of leads and job updates",
      closed: "One tap and we'll keep telling you about leads and jobs on WhatsApp"
    },
    buyer: {
      open: "AskAlert can message you here about your request",
      ending: "One tap gives you a new 24 hours of updates on your request",
      closed: "One tap and we'll keep telling you about your request on WhatsApp"
    }
  },
  strip: { vendor: "Updates on leads and jobs", buyer: "Updates on your request" },
  line: { open: (time) => `WhatsApp is on until ${time}`, closed: "WhatsApp alerts are off", button: { open: "Top up", ending: "Keep it on", closed: "Turn on" } },
  left: (text3) => `${text3} left`,
  notNow: "Not now",
  sheet: {
    vendor: { title: "Get leads on WhatsApp", steps: ["Tap send in WhatsApp", "We confirm", "You get leads and job updates for 24 hours"] },
    buyer: { title: "Get updates on WhatsApp", steps: ["Tap send in WhatsApp", "We confirm", "You get updates for 24 hours"] },
    closedAgo: (hours) => hours < 1 ? "Switched off less than an hour ago" : `Switched off ${hours} hour${hours === 1 ? "" : "s"} ago`,
    never: "You have not written to us on WhatsApp yet",
    openUntil: (time) => `On until ${time}`,
    message: "The message you send",
    button: "Open WhatsApp",
    getting: "Getting your message ready...",
    failed: "Could not get your message ready. Try again.",
    retry: "Try again",
    from: "Free. Use the WhatsApp number on your account.",
    notNow: "Not now",
    done: "You're all set",
    doneText: "AskAlert can message you on WhatsApp",
    close: "Done"
  },
  chip: { open: (time) => `WhatsApp alerts: open until ${time}`, closed: "WhatsApp alerts: off" },
  setting: { title: "Don\u2019t remind me when WhatsApp closes", hint: "The app stops asking you to write to us. The card on your home screen stays.", failed: "Could not save. Try again." },
  admin: {
    title: "WhatsApp window",
    intro: "A window is open for 24 hours after a person\u2019s last message to AskAlert. Counts only: no names, numbers or messages.",
    off: "The card and the pull-up are off. A super admin can turn them on under Feature switches (window_prompt_enabled).",
    openNow: "Open now",
    accounts: "Accounts with a verified number",
    mode: "Reply mode",
    modeUnknown: "Not known yet",
    day: "Day",
    open: "Had an open window",
    opened: "Tapped the button",
    dismissed: 'Said "Not now"',
    failed: "Could not load the figures. Try again.",
    settings: "The waiting times are under Usage costs and limits, WhatsApp window."
  }
};
function detectWindowCode(text3) {
  const match = /^([\s\S]*?)\bkeep\b[^a-z0-9]*(?:my|me)?[^a-z0-9]*ask[^a-z0-9]*al[a-z]{2,5}[^a-z0-9]*al[a-z]{2,6}(?:[^a-z0-9]s)?[^a-z0-9]*on\b([\s\S]*)$/i.exec((text3 ?? "").normalize("NFKC").slice(0, 300));
  if (!match)
    return null;
  const [before, after] = [match[1], match[2]].map((part) => (part ?? "").replace(/[^a-z0-9]/gi, ""));
  if ((before?.length ?? 0) > 12 || (after?.length ?? 0) > 12)
    return null;
  const code = (after ?? "").slice(0, 5).toUpperCase();
  return { code: /^[2-9A-HJKMNP-Z]{5}$/.test(code) ? code : null };
}

// packages/core/dist/money-read.js
var MAX_NAIRA = 21e6;
var MONTH = "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)";
var NOT_MONEY = [
  /(?:https?:\/\/|www\.)\S+|\S+@\S+/g,
  /(?<![\d,.])(?:\+\d[\d\s-]{8,}\d|234[\s-]?[789][01]\d[\d\s-]{6,}\d|0[789][01]\d[\s-]?\d{3}[\s-]?\d{4})(?!\d|,\d)/g,
  /(?<![\d,])(?:19|20)\d\d[-/](?:1[0-2]|0?[1-9])(?:[-/]\d{1,2})?(?!\d)/g,
  /(?<![\d,])\d{1,2}[/.-]\d{1,2}[/.-](?:19|20)?\d\d(?!\d)/g,
  new RegExp(`(?<![\\d,.])\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?![a-z])(?:,?\\s*(?:19|20)\\d\\d)?`, "g"),
  new RegExp(`(?<![a-z])${MONTH}\\s+(?:(?:19|20)\\d\\d|\\d{1,2}(?:st|nd|rd|th)?)(?!\\d|,\\d|[a-z])`, "g"),
  /(?<![\d,])\d{1,2}(?::\d\d)(?!\d)|(?<![\d,.])\d{1,2}\s?[ap]\.?m(?![a-z])\.?/g,
  /(?<![\d,.])\d+(?:st|nd|rd|th)(?![a-z])/g,
  /(?:#|(?<![a-z])(?:ref|reference|invoice|order|booking|receipt|id|code|account|acct)(?![a-z])\.?(?:\s*(?:no\.?|number|#|is))?\s*[:#-]?)\s*[a-z]{0,5}-?\d[\d-]*(?!\d|,\d|[a-z])/g,
  /(?<![a-z0-9])(?!ngn\d|n\d)[a-z]{1,8}[-_]?\d{2,}[a-z0-9-]*/g,
  /(?<![\d,.])\d[\d,]*(?:\.\d+)?\s*(?:litres?|liters?|kg|km|metres?|meters?|sqm|pieces?|pcs|units?|guests?|pax|people|heads?|persons?|rooms?|days?|hours?|hrs?|weeks?|months?|years?|percent|plates?|cartons?|bags?|kva)(?![a-z])|\d+(?:\.\d+)?\s*%/g
];
var UNITS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90
};
var UNIT_WORD = Object.keys(UNITS).sort((a, b) => b.length - a.length).join("|");
var WORD = `(?:${UNIT_WORD}|hundred|thousand|million|grand|half|a|k)`;
var WORD_RUN = new RegExp(`(?<![a-z0-9])(?<!\\d\\s)(?:${UNIT_WORD}|a|half)(?![a-z])(?:(?:\\s+|-)(?:and\\s+)?${WORD}(?![a-z]))*(\\s*naira(?![a-z]))?`, "g");
var FIGURE = /(?:(₦|ngn|(?<![a-z])n(?=\d))\s*)?(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?!\d)(?:(\s*)(k|m|thousand|million|grand)(?![a-z0-9-]))?(\s*naira(?![a-z]))?/g;
function wordValue(run) {
  let total = 0;
  let current = 0;
  const tokens = run.split(/[\s-]+/).filter((t) => t && t !== "and" && t !== "naira");
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    const next = tokens[i + 1];
    if (t in UNITS)
      current += UNITS[t];
    else if (t === "half")
      current += 0.5;
    else if (t === "a") {
      if (next !== "half" && current === 0 && tokens[i - 1] !== "half")
        current = 1;
    } else if (t === "hundred")
      current = (current || 1) * 100;
    else if (t === "million") {
      total += (current || 1) * 1e6;
      current = 0;
    } else {
      total += (current || 1) * 1e3;
      current = 0;
    }
  }
  return total + current;
}
var blank = (text3, re) => text3.replace(re, (m) => "#".repeat(m.length));
function findAmounts(input) {
  let text3 = (input ?? "").toLowerCase();
  for (const re of NOT_MONEY)
    text3 = blank(text3, re);
  const found = [];
  const add = (naira, start, raw) => {
    if (naira > 0 && naira <= MAX_NAIRA)
      found.push({ naira, start, end: start + raw.length });
  };
  text3 = text3.replace(WORD_RUN, (run, naira, offset) => {
    const scaled = /(?<![a-z])(?:thousand|million|grand|k)(?![a-z])/.test(run);
    if (!scaled && !naira)
      return run;
    const value = wordValue(run);
    if (value < 1e3 && !naira)
      return run;
    add(value, offset, run.replace(/\s+$/, ""));
    return "#".repeat(run.length);
  });
  for (const m of text3.matchAll(FIGURE)) {
    const [raw, sign, whole, fraction, gap, scale, naira] = m;
    const base = Number(`${whole.replace(/,/g, "")}${fraction ?? ""}`);
    let factor = 1;
    if (scale === "m" || scale === "million")
      factor = 1e6;
    else if (scale)
      factor = 1e3;
    if (scale === "m" && gap && !sign && !naira)
      continue;
    const marked = Boolean(sign || scale || naira || whole.includes(","));
    if (!marked && (base < 1e3 || base >= 1990 && base <= 2099))
      continue;
    add(Math.round(base * factor * 100) / 100, m.index, raw.replace(/\s+$/, ""));
  }
  return found.sort((a, b) => a.start - b.start);
}
function readMoney(input) {
  const amounts = [...new Set(findAmounts(input).map((s) => Math.round(s.naira * 100)))];
  if (amounts.length === 1)
    return { status: "one", amountMinor: amounts[0], amounts };
  return amounts.length === 0 ? { status: "none", amountMinor: null, amounts } : { status: "ambiguous", amountMinor: null, amounts };
}
function replaceAmounts(input, replacement) {
  let out = input ?? "";
  for (const span of findAmounts(out).reverse())
    out = `${out.slice(0, span.start)}${replacement}${out.slice(span.end)}`;
  return out;
}

// packages/whatsapp-inbound/src/meta-fields.ts
var META_FIELDS = {
  /** contacts[].user_id */
  contactUserId: "user_id",
  /** contacts[].wa_id: the number, left out when the person has a username and has not shared it. */
  contactPhone: "wa_id",
  /** messages[].from_user_id */
  messageUserId: "from_user_id",
  /** messages[].from: the number, left out in the same case. */
  messagePhone: "from"
};

// packages/whatsapp-inbound/src/parse.ts
var metaTextSchema = external_exports.object({ body: external_exports.string().optional() }).passthrough();
var metaInteractiveSchema = external_exports.object({
  type: external_exports.string().optional(),
  button_reply: external_exports.object({ id: external_exports.string(), title: external_exports.string().optional() }).optional(),
  list_reply: external_exports.object({ id: external_exports.string(), title: external_exports.string().optional() }).optional(),
  nfm_reply: external_exports.object({
    response_json: external_exports.string().optional(),
    body: external_exports.string().optional(),
    name: external_exports.string().optional()
  }).optional()
}).passthrough();
var metaMediaSchema = external_exports.object({
  id: external_exports.string().optional(),
  mime_type: external_exports.string().optional(),
  sha256: external_exports.string().optional(),
  caption: external_exports.string().optional()
}).passthrough();
var metaLocationSchema = external_exports.object({
  latitude: external_exports.number(),
  longitude: external_exports.number(),
  name: external_exports.string().optional(),
  address: external_exports.string().optional()
}).passthrough();
var metaReactionSchema = external_exports.object({
  message_id: external_exports.string().optional(),
  emoji: external_exports.string().optional()
}).passthrough();
var TEMPLATE_BUTTON_IDS = {
  quote: "lead:quote",
  "use my rate card": "lead:rate_card",
  "use rate card": "lead:rate_card",
  "rate card": "lead:rate_card",
  decline: "lead:decline"
};
var metaMessageSchema = external_exports.object({
  [META_FIELDS.messagePhone]: external_exports.string().optional(),
  [META_FIELDS.messageUserId]: external_exports.string().optional(),
  context: external_exports.object({ id: external_exports.string().optional() }).passthrough().optional(),
  id: external_exports.string(),
  timestamp: external_exports.string(),
  type: external_exports.string().optional(),
  text: metaTextSchema.optional(),
  interactive: metaInteractiveSchema.optional(),
  /** A tap on a quick-reply button of a template message (the closed-window lead alert). */
  button: external_exports.object({ payload: external_exports.string().optional(), text: external_exports.string().optional() }).passthrough().optional(),
  image: metaMediaSchema.optional(),
  audio: metaMediaSchema.optional(),
  document: metaMediaSchema.optional(),
  video: metaMediaSchema.optional(),
  location: metaLocationSchema.optional(),
  reaction: metaReactionSchema.optional()
}).passthrough();
var metaStatusErrorSchema = external_exports.object({
  code: external_exports.union([external_exports.number(), external_exports.string()]).optional(),
  title: external_exports.string().optional()
}).passthrough();
var metaStatusSchema = external_exports.object({
  id: external_exports.string(),
  status: external_exports.string(),
  timestamp: external_exports.string(),
  errors: external_exports.array(metaStatusErrorSchema).optional()
}).passthrough();
var metaValueSchema = external_exports.object({
  messaging_product: external_exports.string().optional(),
  metadata: external_exports.object({
    display_phone_number: external_exports.string().optional(),
    phone_number_id: external_exports.string().optional()
  }).passthrough().optional(),
  contacts: external_exports.array(
    external_exports.object({
      [META_FIELDS.contactPhone]: external_exports.string().optional(),
      [META_FIELDS.contactUserId]: external_exports.string().optional(),
      profile: external_exports.object({ name: external_exports.string().optional() }).passthrough().optional()
    }).passthrough()
  ).optional(),
  messages: external_exports.array(metaMessageSchema).optional(),
  statuses: external_exports.array(metaStatusSchema).optional()
}).passthrough();
var metaChangeSchema = external_exports.object({
  field: external_exports.string().optional(),
  value: metaValueSchema.optional()
}).passthrough();
var metaEntrySchema = external_exports.object({
  id: external_exports.string().optional(),
  changes: external_exports.array(metaChangeSchema).optional()
}).passthrough();
var metaWhatsAppWebhookSchema = external_exports.object({
  object: external_exports.string().optional(),
  entry: external_exports.array(metaEntrySchema).optional()
}).passthrough();
function parseTimestamp(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    return Math.floor(Date.now() / 1e3);
  }
  return n;
}
function mapMessage(message, phoneNumberId, profileName) {
  const userId = message[META_FIELDS.messageUserId];
  const type = (message.type ?? "unsupported").toLowerCase();
  const base = {
    wamid: message.id,
    waId: message[META_FIELDS.messagePhone] ?? "",
    ...userId && isWhatsAppUserId(userId) ? { userId } : {},
    timestamp: parseTimestamp(message.timestamp),
    phoneNumberId,
    profileName,
    ...message.context?.id ? { contextWamid: message.context.id } : {}
  };
  if (type === "text") {
    return { ...base, kind: "text", text: message.text?.body ?? "" };
  }
  if (type === "interactive") {
    const interactive = message.interactive;
    if (interactive?.button_reply?.id) {
      return {
        ...base,
        kind: "interactive_button",
        replyId: interactive.button_reply.id,
        text: interactive.button_reply.title
      };
    }
    if (interactive?.list_reply?.id) {
      return {
        ...base,
        kind: "interactive_list",
        replyId: interactive.list_reply.id,
        text: interactive.list_reply.title
      };
    }
    if (interactive?.nfm_reply) {
      return {
        ...base,
        kind: "flow_reply",
        text: interactive.nfm_reply.body ?? interactive.nfm_reply.response_json
      };
    }
    return { ...base, kind: "unsupported" };
  }
  if (type === "button") {
    const payload = (message.button?.payload ?? "").trim();
    const label = (message.button?.text ?? "").trim();
    const known = TEMPLATE_BUTTON_IDS[label.toLowerCase()];
    const replyId = payload.startsWith("lead:") ? payload : known ?? (payload || label);
    return replyId ? { ...base, kind: "interactive_button", replyId, text: label || void 0 } : { ...base, kind: "unsupported" };
  }
  if (type === "image") {
    return {
      ...base,
      kind: "image",
      text: message.image?.caption,
      mediaRef: {
        id: message.image?.id,
        mimeType: message.image?.mime_type,
        sha256: message.image?.sha256,
        caption: message.image?.caption
      }
    };
  }
  if (type === "audio") {
    return {
      ...base,
      kind: "audio",
      mediaRef: {
        id: message.audio?.id,
        mimeType: message.audio?.mime_type,
        sha256: message.audio?.sha256
      }
    };
  }
  if (type === "video") {
    return {
      ...base,
      kind: "video",
      text: message.video?.caption,
      mediaRef: {
        id: message.video?.id,
        mimeType: message.video?.mime_type,
        sha256: message.video?.sha256,
        caption: message.video?.caption
      }
    };
  }
  if (type === "document") {
    return {
      ...base,
      kind: "document",
      text: message.document?.caption,
      mediaRef: {
        id: message.document?.id,
        mimeType: message.document?.mime_type,
        sha256: message.document?.sha256,
        caption: message.document?.caption
      }
    };
  }
  if (type === "location" && message.location) {
    return {
      ...base,
      kind: "location",
      location: {
        latitude: message.location.latitude,
        longitude: message.location.longitude,
        name: message.location.name,
        address: message.location.address
      },
      text: message.location.name ?? message.location.address
    };
  }
  if (type === "reaction") {
    return {
      ...base,
      kind: "reaction",
      reactionEmoji: message.reaction?.emoji,
      text: message.reaction?.emoji
    };
  }
  return { ...base, kind: "unsupported" };
}
function parseWhatsAppWebhook(payload, expectedPhoneNumberId) {
  const parsed = metaWhatsAppWebhookSchema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, errorCode: "malformed_payload" };
  }
  const inbound = [];
  const statuses = [];
  let sawOtherPhone = false;
  let sawOurPhone = false;
  for (const entry of parsed.data.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (!value) {
        continue;
      }
      const phoneNumberId = value.metadata?.phone_number_id ?? "";
      if (expectedPhoneNumberId && phoneNumberId && phoneNumberId !== expectedPhoneNumberId) {
        sawOtherPhone = true;
        continue;
      }
      if (phoneNumberId) {
        sawOurPhone = true;
      }
      const namesBySender = /* @__PURE__ */ new Map();
      for (const contact of value.contacts ?? []) {
        for (const id of [contact[META_FIELDS.contactPhone], contact[META_FIELDS.contactUserId]]) if (id) namesBySender.set(id, contact.profile?.name);
      }
      for (const message of value.messages ?? []) {
        if (message.type === "system") continue;
        const sender = message[META_FIELDS.messagePhone] ?? message[META_FIELDS.messageUserId];
        if (!sender) continue;
        inbound.push(mapMessage(message, phoneNumberId || expectedPhoneNumberId, namesBySender.get(sender)));
      }
      for (const status of value.statuses ?? []) {
        const err = status.errors?.[0];
        statuses.push({
          wamid: status.id,
          status: status.status.toLowerCase(),
          timestamp: parseTimestamp(status.timestamp),
          errorCode: err?.code != null ? String(err.code) : void 0,
          errorTitle: err?.title,
          phoneNumberId: phoneNumberId || expectedPhoneNumberId
        });
      }
    }
  }
  if (inbound.length === 0 && statuses.length === 0) {
    if (sawOtherPhone && !sawOurPhone) {
      return { ok: true, ignoredPhoneNumberId: true, inbound: [], statuses: [] };
    }
    return { ok: true, ignoredPhoneNumberId: false, inbound: [], statuses: [] };
  }
  inbound.sort((a, b) => a.timestamp - b.timestamp || a.wamid.localeCompare(b.wamid));
  statuses.sort((a, b) => a.timestamp - b.timestamp || a.wamid.localeCompare(b.wamid));
  return {
    ok: true,
    ignoredPhoneNumberId: false,
    inbound,
    statuses
  };
}

// packages/whatsapp-inbound/src/phone.ts
function normalizeWaIdToE164(waId, defaultRegion = "NG") {
  const trimmed = waId.trim();
  if (!trimmed) {
    return null;
  }
  let digits2 = trimmed.replace(/\D/g, "");
  if (!digits2) {
    return null;
  }
  if (trimmed.startsWith("+")) {
    const e1642 = `+${digits2}`;
    return /^\+[1-9][0-9]{7,14}$/.test(e1642) ? e1642 : null;
  }
  if (defaultRegion === "NG") {
    if (digits2.startsWith("0") && digits2.length === 11) {
      digits2 = `234${digits2.slice(1)}`;
    } else if (digits2.length === 10 && (digits2.startsWith("7") || digits2.startsWith("8") || digits2.startsWith("9"))) {
      digits2 = `234${digits2}`;
    }
  }
  const e164 = `+${digits2}`;
  return /^\+[1-9][0-9]{7,14}$/.test(e164) ? e164 : null;
}
async function hashPhoneE164(phoneE164, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(phoneE164));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function phoneLogToken(phoneE164) {
  if (isUsernameAccountKey(phoneE164)) return "\u2026user";
  const digits2 = phoneE164.replace(/\D/g, "");
  if (digits2.length < 4) {
    return "***";
  }
  return `\u2026${digits2.slice(-4)}`;
}

// packages/whatsapp-inbound/src/user-id.ts
var hashWhatsAppUserId = (userId, secret) => hashPhoneE164(userId, secret);
var encoder = new TextEncoder();
var toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
var fromBase64 = (text3) => {
  const raw = atob(text3);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
};
async function sealKey(secret) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`wa-user-id:${secret}`));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function sealWhatsAppUserId(userId, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKey(secret), encoder.encode(userId)));
  return `${toBase64(iv)}.${toBase64(data)}`;
}
async function openWhatsAppUserId(sealed, secret) {
  const [iv, data] = sealed.split(".");
  if (!iv || !data) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, await sealKey(secret), fromBase64(data));
    const userId = new TextDecoder().decode(plain);
    return isWhatsAppUserId(userId) ? userId : null;
  } catch {
    return null;
  }
}
async function allowlistKeys(entries, secret) {
  return Promise.all(
    entries.map(async (entry) => isWhatsAppUserId(entry) ? usernameAccountKey(await hashWhatsAppUserId(entry, secret)) : entry)
  ).then((keys) => keys.filter((key, i) => key !== entries[i] || !isUsernameAccountKey(key)));
}

// packages/whatsapp-inbound/src/keywords.ts
function detectCommandKeyword(text3) {
  if (!text3) {
    return null;
  }
  const normalized = text3.trim().toUpperCase().replace(/\s+/g, " ");
  if (normalized === "STOP" || normalized === "UNSUBSCRIBE") {
    return "stop";
  }
  if (normalized === "START" || normalized === "SUBSCRIBE") {
    return "start";
  }
  if (normalized === "MENU") {
    return "menu";
  }
  if (normalized === "LINK" || normalized === "ACCOUNT" || normalized === "MY ACCOUNT" || normalized === "CREATE MY ACCOUNT") {
    return "account";
  }
  if (normalized === "HELP") {
    return "help";
  }
  if (normalized === "RESTART") {
    return "restart";
  }
  if (normalized === "CANCEL") {
    return "cancel";
  }
  if (normalized === "HUMAN" || normalized === "AGENT" || normalized === "SUPPORT") {
    return "human";
  }
  return null;
}
function detectChatWord(text3) {
  const match = /^\s*(block|unblock|report)\s*[.!]?\s*$/i.exec(text3 ?? "");
  return match ? match[1].toLowerCase() : null;
}
function chatWordReply(word, result) {
  switch (result) {
    case "blocked":
      return "Done. You will not get chat messages from this person any more. Your bookings, payments and refunds continue. Reply UNBLOCK to undo this, or REPORT to tell our team.";
    case "already":
      return "You have already blocked this person. Reply UNBLOCK to undo this.";
    case "unblocked":
      return "Done. You and this person can chat again.";
    case "not_blocked":
      return "You have not blocked this person.";
    case "reported":
      return "Thank you. Our team will look at this chat. The other person is not told. To stop messages from this person, reply BLOCK.";
    case "limit":
      return `You have reached the limit for today. Please use Help in the AskAlert app if you need to ${word === "report" ? "report" : "block"} someone else.`;
    case "pick":
      return `Who is this about? Swipe right on a message from that person and reply ${word.toUpperCase()}.`;
  }
}
var CHAT_PEOPLE_COPY = {
  chat_unavailable: "This person is not available to chat.",
  chat_blocked_by_you: "You blocked this person, so this was not sent. Reply UNBLOCK to chat again.",
  chat_sender_paused: "Your chat is paused by our team, so this was not sent. Your bookings and payments continue. Contact us from Help in the AskAlert app.",
  feature_paused: "This is paused on your account, so it was not sent. Open Account in the AskAlert app to see until when, and to ask us to look again.",
  account_paused: "This person is not available to chat."
};
function helpBody(role = "buyer") {
  const chat = role === "vendor" ? [
    "\u2022 Answer a buyer: tap Reply on their message, swipe-reply to it, or just type. If two buyers wrote at about the same time I will ask which chat.",
    "\u2022 New lead: tap Quote, Ask or Decline on the alert."
  ] : [
    "\u2022 Answer a vendor: tap Reply on their message, swipe-reply to it, or just type. If two vendors wrote at about the same time I will ask which chat.",
    "\u2022 New request: tell me what you need."
  ];
  return [
    "AskAlert on WhatsApp",
    ...chat,
    "\u2022 MENU: main options. It also brings the assistant back after a support chat.",
    "\u2022 HELP: this message.",
    "\u2022 CONTINUE or CANCEL: finish or drop an unfinished request.",
    "\u2022 RESTART: start a new request.",
    "\u2022 SUPPORT (or HUMAN, AGENT): talk to a person.",
    "\u2022 BLOCK or REPORT: swipe a chat message and reply with the word. UNBLOCK undoes a block.",
    "\u2022 STOP / START: opt out or back in."
  ].join("\n");
}
function menuBody() {
  return "Choose: start a new request (send what you need), HELP for commands, or HUMAN for a person.";
}
function humanAckBody() {
  return "A person from AskAlert will take over this chat. The bot is paused here. Reply START if you opted out earlier, or wait for our reply.";
}
function detectPhoneVerifyCode(text3) {
  if (!text3) return null;
  const match = /\bVERIFY\b[\s:]*AA[\s-]?([A-Z0-9]{6})\b/i.exec(text3);
  if (!match?.[1]) return null;
  return `AA-${match[1].toUpperCase()}`;
}
function detectLoginCode(text3) {
  const match = /^\s*LOGIN[\s:]*(\d{3})[\s-]?(\d{3})\s*$/i.exec(text3 ?? "");
  return match ? `${match[1]}${match[2]}` : null;
}
function phoneVerifyReplyBody(outcome, meta) {
  switch (outcome) {
    case "verified":
      return meta?.mergedRequests && meta.mergedRequests > 0 ? `Your WhatsApp number is verified on AskAlert, and we linked ${meta.mergedRequests} previous request${meta.mergedRequests === 1 ? "" : "s"} to your account. Return to AskAlert to continue.` : "Your WhatsApp number is verified on AskAlert. Return to AskAlert to continue.";
    case "expired":
      return "That verification code has expired. Go back to AskAlert and tap Resend to get a fresh code.";
    case "too_many_attempts":
      return "Too many tries on that code. Go back to AskAlert and request a new verification code.";
    case "number_mismatch":
      return meta?.senderAvailable ? 'This WhatsApp number does not match the number you entered on AskAlert. Go back to AskAlert and choose "Use this WhatsApp number instead", or send the code from the number you typed.' : "This WhatsApp number does not match the number you entered on AskAlert. Send the code from the number you typed, or contact support@askalert.com.";
    case "already_verified_elsewhere":
      return "This WhatsApp number is already linked to an AskAlert account. Sign in to that account instead, or contact support@askalert.com.";
    case "rate_limited":
      return "Too many verification attempts right now. Please wait an hour and try again.";
    case "not_found":
    case "invalid_phone":
    case "already_processed":
      return "We could not match that verification code. Check the code on AskAlert or request a fresh one.";
  }
}

// packages/conversation/dist/types.js
var involvementModeSchema = external_exports.enum(["match", "relay", "assist", "autopilot"]);
var emptyDraft = () => ({
  categorySlug: null,
  typeSlug: null,
  items: [],
  startDate: null,
  stateSlug: null,
  locationSlug: null,
  budgetMaxMinor: null,
  involvement: null
});
function createCaptureSession(id = `cap_${Date.now()}`) {
  return {
    id,
    step: "category",
    draft: emptyDraft(),
    pendingServiceLoop: false,
    gaps: [],
    history: [],
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    replyVersion: 1
  };
}
function encodeReplyId(version, action) {
  return `r${version}:${action}`;
}
function stripReplyVersion(raw) {
  const match = raw.match(/^r(\d+):(.+)$/);
  if (!match) {
    return { version: null, action: raw };
  }
  const version = Number(match[1]);
  return {
    version: Number.isFinite(version) ? version : null,
    action: match[2]
  };
}

// packages/catalog/dist/schemas.js
var pricingModelSchema = external_exports.enum([
  "banded",
  "per_unit",
  "flat",
  "package",
  "quote_only"
]);
var dimensionSchema = external_exports.enum([
  "guests",
  "hours",
  "nights",
  "units",
  "guards",
  "items",
  "pieces",
  "sqm",
  "none"
]);
var inspectionModeSchema = external_exports.enum(["none", "optional", "required"]);
var inspectionTypeSchema = external_exports.enum([
  "home_visit",
  "workshop_diagnostic",
  "site_measure",
  "property_viewing",
  "handover_check"
]);
var creditPolicySchema = external_exports.enum(["full_fee", "none"]);
var CATALOG_STRUCTURE_VERSION = 2;
var rateBasisSchema = external_exports.enum(["per_unit", "total"]);
var catalogStatusSchema = external_exports.enum(["draft", "active", "paused", "archived"]);
var catalogCategoryStatusSchema = external_exports.enum(["draft", "pilot", "live", "active", "paused", "archived"]).transform((status) => status === "active" ? "live" : status);
var aliasLanguageSchema = external_exports.enum(["en", "pcm", "yo", "ig", "ha"]);
var aliasEntitySchema = external_exports.enum(["category", "type", "service"]);
var attributeScopeSchema = external_exports.enum(["category", "type", "service"]);
var attributeTypeSchema = external_exports.enum([
  "text",
  "number",
  "money",
  "date",
  "select",
  "multi",
  "area",
  "boolean"
]);
var appliesToSchema = external_exports.enum(["need", "offer", "both"]);
var attributeValidationSchema = external_exports.object({
  min: external_exports.number().optional(),
  max: external_exports.number().optional(),
  min_length: external_exports.number().int().nonnegative().optional(),
  max_length: external_exports.number().int().positive().optional(),
  pattern: external_exports.string().optional(),
  min_date: external_exports.string().optional(),
  max_date: external_exports.string().optional()
}).strict();
var catalogAliasSchema = external_exports.object({
  alias: external_exports.string().min(1),
  language: aliasLanguageSchema
}).strict();
var rateBandSchema = external_exports.object({
  dimMin: external_exports.number().int().nonnegative(),
  dimMax: external_exports.number().int().positive(),
  basis: rateBasisSchema,
  priceMinor: external_exports.number().int().positive(),
  currency: external_exports.literal("NGN"),
  label: external_exports.string().min(1).optional()
}).strict().superRefine((band, ctx) => {
  if (band.dimMin > band.dimMax) {
    ctx.addIssue({
      code: external_exports.ZodIssueCode.custom,
      message: "dimMin must not be greater than dimMax.",
      path: ["dimMin"]
    });
  }
});
var catalogAttributeSchema = external_exports.object({
  key: external_exports.string().min(1).regex(/^[a-z][a-z0-9_]*$/, "Attribute key must be snake_case"),
  label: external_exports.string().min(1),
  type: attributeTypeSchema,
  required: external_exports.boolean(),
  applies_to: appliesToSchema,
  options: external_exports.array(external_exports.string().min(1)).optional(),
  unit: external_exports.string().min(1).optional(),
  validation: attributeValidationSchema.optional(),
  sort: external_exports.number().int().nonnegative().default(0)
}).strict();
var categoryTypeSchema = external_exports.object({
  slug: external_exports.string().min(1).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be kebab-case"),
  name: external_exports.string().min(1),
  aliases: external_exports.array(catalogAliasSchema).default([]),
  status: catalogStatusSchema.default("active"),
  sort: external_exports.number().int().nonnegative().default(0),
  attributes: external_exports.array(catalogAttributeSchema).default([])
}).strict();
var servicePackageSchema = external_exports.object({
  slug: external_exports.string().min(1),
  name: external_exports.string().min(1),
  priceMinor: external_exports.number().int().positive(),
  currency: external_exports.literal("NGN"),
  inclusions: external_exports.array(external_exports.string().min(1)).default([])
}).strict();
var inspectionFeeBoundSchema = external_exports.object({
  location_tier: external_exports.string().min(1),
  min_minor: external_exports.number().int().nonnegative(),
  max_minor: external_exports.number().int().positive(),
  default_minor: external_exports.number().int().positive()
}).strict().superRefine((bound, ctx) => {
  if (bound.min_minor > bound.default_minor || bound.default_minor > bound.max_minor) {
    ctx.addIssue({
      code: external_exports.ZodIssueCode.custom,
      message: "Inspection fee default must sit between the minimum and the maximum.",
      path: ["default_minor"]
    });
  }
});
var milestoneStepSchema = external_exports.object({
  slug: external_exports.string().min(1).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be kebab-case"),
  name: external_exports.string().min(1),
  sort: external_exports.number().int().nonnegative().default(0)
}).strict();
var commonJobSchema = external_exports.object({
  slug: external_exports.string().min(1).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be kebab-case"),
  name: external_exports.string().min(1),
  price_minor: external_exports.number().int().positive(),
  currency: external_exports.literal("NGN")
}).strict();
var vendorRequirementSchema = external_exports.object({
  key: external_exports.string().min(1).regex(/^[a-z][a-z0-9_]*$/, "Requirement key must be snake_case"),
  label: external_exports.string().min(1)
}).strict();
var serviceDefinitionObject = external_exports.object({
  slug: external_exports.string().min(1).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be kebab-case"),
  name: external_exports.string().min(1),
  description: external_exports.string().default(""),
  status: catalogStatusSchema.default("active"),
  sort: external_exports.number().int().nonnegative().default(0),
  pricing_model: pricingModelSchema,
  dimension: dimensionSchema,
  dimension_label: external_exports.string().min(1).optional(),
  unit_label: external_exports.string().min(1).optional(),
  min_value: external_exports.number().int().nonnegative().optional(),
  max_value: external_exports.number().int().positive().optional(),
  step: external_exports.number().int().positive().default(1),
  default_bands: external_exports.array(rateBandSchema).default([]),
  unit_singular: external_exports.string().min(1).max(30).optional(),
  unit_plural: external_exports.string().min(1).max(30).optional(),
  quantity_mode: external_exports.enum(["count", "none"]).optional(),
  suggested_min: external_exports.number().int().positive().optional(),
  suggested_max: external_exports.number().int().positive().optional(),
  quantity_min: external_exports.number().int().positive().optional(),
  quantity_max: external_exports.number().int().positive().optional(),
  packages: external_exports.array(servicePackageSchema).default([]),
  allow_custom_bands: external_exports.boolean().default(true),
  requires_inspection: external_exports.boolean().default(false),
  inspection_mode: inspectionModeSchema.default("none"),
  inspection_type: inspectionTypeSchema.optional(),
  inspection_fee_bounds: external_exports.array(inspectionFeeBoundSchema).default([]),
  platform_share_pct_of_inspection: external_exports.number().int().min(0).max(100).default(20),
  platform_share_min_minor: external_exports.number().int().nonnegative().default(0),
  credit_policy: creditPolicySchema.default("full_fee"),
  credit_valid_days: external_exports.number().int().positive().default(14),
  quote_validity_hours: external_exports.number().int().positive().default(48),
  itemized_quote_required: external_exports.boolean().default(false),
  warranty_days: external_exports.number().int().nonnegative().default(0),
  milestone_template: external_exports.array(milestoneStepSchema).default([]),
  common_jobs: external_exports.array(commonJobSchema).default([]),
  handover_check: external_exports.boolean().default(false),
  security_deposit: external_exports.boolean().default(false),
  default_lead_time_hours: external_exports.number().int().nonnegative().default(24),
  regulated: external_exports.boolean().default(false),
  required_documents: external_exports.array(external_exports.string().min(1)).default([]),
  aliases: external_exports.array(catalogAliasSchema).default([]),
  type_slugs: external_exports.array(external_exports.string().min(1)).min(1),
  attributes: external_exports.array(catalogAttributeSchema).default([])
}).strict().superRefine((service, ctx) => {
  if (service.min_value !== void 0 && service.max_value !== void 0 && service.min_value >= service.max_value) {
    ctx.addIssue({
      code: external_exports.ZodIssueCode.custom,
      message: "min_value must be less than max_value.",
      path: ["min_value"]
    });
  }
  for (const [low, high] of [["suggested_min", "suggested_max"], ["quantity_min", "quantity_max"]]) {
    const a = service[low];
    const b = service[high];
    if (a !== void 0 && b !== void 0 && a > b) {
      ctx.addIssue({ code: external_exports.ZodIssueCode.custom, message: `${low} must not be greater than ${high}.`, path: [low] });
    }
  }
  if (service.pricing_model === "banded" && service.default_bands.length === 0) {
    ctx.addIssue({
      code: external_exports.ZodIssueCode.custom,
      message: "Banded services need at least one default band.",
      path: ["default_bands"]
    });
  }
  if (service.pricing_model === "package" && service.packages.length === 0) {
    ctx.addIssue({
      code: external_exports.ZodIssueCode.custom,
      message: "Package services need at least one package.",
      path: ["packages"]
    });
  }
  if (service.regulated && service.required_documents.length === 0) {
    ctx.addIssue({
      code: external_exports.ZodIssueCode.custom,
      message: "Regulated services need required_documents.",
      path: ["required_documents"]
    });
  }
  if (service.inspection_mode === "required" && !service.requires_inspection) {
    ctx.addIssue({
      code: external_exports.ZodIssueCode.custom,
      message: "inspection_mode required also sets requires_inspection.",
      path: ["requires_inspection"]
    });
  }
});
var serviceDefinitionSchema = external_exports.preprocess((input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return input;
  }
  const row = { ...input };
  if (row.inspection_mode === "required") {
    row.requires_inspection = true;
  } else if (row.inspection_mode === void 0 && row.requires_inspection === true) {
    row.inspection_mode = "required";
  }
  return row;
}, serviceDefinitionObject);
var catalogCategorySeedSchema = external_exports.object({
  category_slug: external_exports.string().min(1).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be kebab-case"),
  category_name: external_exports.string().min(1),
  type_label: external_exports.string().min(1).default("Type"),
  status: catalogCategoryStatusSchema.default("live"),
  /** Used by services that set none of their own. */
  unit_singular: external_exports.string().min(1).max(30).optional(),
  unit_plural: external_exports.string().min(1).max(30).optional(),
  quantity_mode: external_exports.enum(["count", "none"]).optional(),
  redirect_slug: external_exports.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  vendor_requirements: external_exports.array(vendorRequirementSchema).default([]),
  types: external_exports.array(categoryTypeSchema).min(1),
  services: external_exports.array(serviceDefinitionSchema).min(1),
  attributes: external_exports.array(catalogAttributeSchema).default([]),
  aliases: external_exports.array(catalogAliasSchema).default([])
}).strict().superRefine((seed, ctx) => {
  if (seed.status === "archived" && !seed.redirect_slug) {
    ctx.addIssue({
      code: external_exports.ZodIssueCode.custom,
      message: "Archived categories need redirect_slug.",
      path: ["redirect_slug"]
    });
  }
  const typeSlugs = new Set(seed.types.map((t) => t.slug));
  for (const service of seed.services) {
    for (const typeSlug of service.type_slugs) {
      if (!typeSlugs.has(typeSlug)) {
        ctx.addIssue({
          code: external_exports.ZodIssueCode.custom,
          message: `Service "${service.slug}" references unknown type "${typeSlug}".`,
          path: ["services"]
        });
      }
    }
  }
});
var catalogVersionSnapshotSchema = external_exports.object({
  version: external_exports.number().int().positive(),
  category_slug: external_exports.string().min(1),
  category_name: external_exports.string().min(1),
  type_label: external_exports.string().min(1),
  status: catalogCategoryStatusSchema.default("live"),
  redirect_slug: external_exports.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  vendor_requirements: external_exports.array(vendorRequirementSchema).default([]),
  types: external_exports.array(categoryTypeSchema),
  services: external_exports.array(serviceDefinitionSchema),
  attributes: external_exports.array(catalogAttributeSchema.extend({
    scope: attributeScopeSchema,
    scope_slug: external_exports.string().min(1)
  })),
  aliases: external_exports.array(catalogAliasSchema.extend({
    entity: aliasEntitySchema,
    entity_slug: external_exports.string().min(1)
  })),
  service_type_links: external_exports.array(external_exports.object({
    service_slug: external_exports.string().min(1),
    type_slug: external_exports.string().min(1)
  }).strict())
}).strict();

// packages/catalog/dist/validate-catalog-seed.js
function validateCatalogSeed(input) {
  const parsed = catalogCategorySeedSchema.safeParse(input);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`);
    return { ok: false, errors };
  }
  return { ok: true, errors: [], seed: parsed.data };
}

// packages/catalog/dist/active-catalog.js
var active = null;
var listeners = /* @__PURE__ */ new Set();
function setActiveCatalog(next) {
  if (active?.version === next?.version && active?.seeds === next?.seeds)
    return;
  active = next;
  for (const listener of listeners)
    listener();
}
function getActiveCatalog() {
  return active;
}
function getActiveCatalogVersion() {
  return active?.version ?? 0;
}
function categoryAvailability(status) {
  switch (status) {
    case "draft":
      return "hidden";
    case "pilot":
      return "concierge";
    case "live":
      return "full";
    case "paused":
      return "back_soon";
    case "archived":
      return "redirect";
  }
}
var publishedCatalogSchema = external_exports.object({
  version: external_exports.number().int().positive(),
  published_at: external_exports.string().nullable().optional(),
  categories: external_exports.array(external_exports.unknown())
});
function parsePublishedCatalog(payload) {
  const parsed = publishedCatalogSchema.safeParse(payload);
  if (!parsed.success)
    return null;
  const seeds = [];
  for (const raw of parsed.data.categories) {
    const result = validateCatalogSeed(raw);
    if (!result.ok || !result.seed)
      return null;
    seeds.push(result.seed);
  }
  return {
    version: parsed.data.version,
    publishedAt: parsed.data.published_at ?? null,
    seeds
  };
}

// packages/catalog/dist/travel.js
var TRAVEL_TOUR = {
  slug: "travel-tour",
  name: "Travel & Tour",
  links: [{ categorySlug: "auto-services", serviceSlug: "airport-transfer", name: "Airport pickup and transfer" }]
};
var SWITCHED = new Set(TRAVEL_TOUR.links.map((l) => `${l.categorySlug}/${l.serviceSlug}`));
var switches = {};
var listeners2 = /* @__PURE__ */ new Set();
function setServiceSwitches(value) {
  switches = value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, on]) => [key, on === true])) : {};
  listeners2.forEach((listener) => listener());
}
function isServiceOffered(categorySlug, serviceSlug) {
  const key = `${categorySlug}/${serviceSlug}`;
  return !SWITCHED.has(key) || switches[key] === true;
}
function bookingKindOf(categorySlug, serviceSlug) {
  return SWITCHED.has(`${categorySlug}/${serviceSlug}`) ? "scheduled_service" : "on_site_job";
}
function travelLinks() {
  if (switches[TRAVEL_TOUR.slug] !== true)
    return [];
  return TRAVEL_TOUR.links.filter((l) => isServiceOffered(l.categorySlug, l.serviceSlug));
}
async function syncServiceSwitches(client) {
  const { data, error } = await client.rpc("public_service_switches");
  if (!error)
    setServiceSwitches(data);
}

// packages/catalog/dist/seeds/auto-services.json
var auto_services_default = {
  category_slug: "auto-services",
  quantity_mode: "none",
  category_name: "Auto Services",
  type_label: "Vehicle type",
  status: "active",
  aliases: [
    { alias: "auto services", language: "en" },
    { alias: "car hire", language: "en" },
    { alias: "mechanic", language: "pcm" }
  ],
  types: [
    { slug: "sedan", name: "Sedan", aliases: [{ alias: "car", language: "en" }], status: "active", sort: 0, attributes: [] },
    { slug: "suv", name: "SUV", aliases: [], status: "active", sort: 1, attributes: [] },
    { slug: "luxury", name: "Luxury", aliases: [], status: "active", sort: 2, attributes: [] },
    { slug: "van-bus", name: "Van and bus", aliases: [{ alias: "bus", language: "en" }], status: "active", sort: 3, attributes: [] },
    { slug: "truck", name: "Truck", aliases: [], status: "active", sort: 4, attributes: [] },
    { slug: "motorcycle", name: "Motorcycle", aliases: [{ alias: "okada", language: "pcm" }, { alias: "bike", language: "en" }], status: "active", sort: 5, attributes: [] }
  ],
  services: [
    {
      slug: "diagnostics-and-inspection",
      quantity_mode: "none",
      name: "Diagnostics and inspection",
      pricing_model: "flat",
      dimension: "none",
      default_bands: [
        { dimMin: 1, dimMax: 1, basis: "total", priceMinor: 15e5, currency: "NGN" }
      ],
      inspection_mode: "optional",
      inspection_type: "workshop_diagnostic",
      inspection_fee_bounds: [
        { location_tier: "default", min_minor: 5e5, max_minor: 3e6, default_minor: 15e5 }
      ],
      aliases: [{ alias: "diagnosis", language: "en" }, { alias: "check engine", language: "pcm" }],
      type_slugs: ["sedan", "suv", "luxury", "van-bus", "truck", "motorcycle"]
    },
    {
      slug: "engine-and-mechanical-repair",
      quantity_mode: "none",
      name: "Engine and mechanical repair",
      pricing_model: "quote_only",
      dimension: "none",
      inspection_mode: "required",
      inspection_type: "workshop_diagnostic",
      inspection_fee_bounds: [
        { location_tier: "default", min_minor: 5e5, max_minor: 5e6, default_minor: 15e5 }
      ],
      itemized_quote_required: true,
      warranty_days: 7,
      aliases: [
        { alias: "mechanic", language: "en" },
        { alias: "mech", language: "pcm" },
        { alias: "mobile mechanic", language: "en" },
        { alias: "meka", language: "yo" }
      ],
      type_slugs: ["sedan", "suv", "luxury", "van-bus", "truck", "motorcycle"]
    },
    {
      slug: "auto-electrical",
      quantity_mode: "none",
      name: "Auto electrical",
      pricing_model: "quote_only",
      dimension: "none",
      inspection_mode: "required",
      inspection_type: "workshop_diagnostic",
      itemized_quote_required: true,
      warranty_days: 7,
      aliases: [{ alias: "auto electrician", language: "en" }, { alias: "wiring", language: "en" }],
      type_slugs: ["sedan", "suv", "luxury", "van-bus", "truck", "motorcycle"]
    },
    {
      slug: "car-ac",
      quantity_mode: "none",
      name: "Car AC",
      pricing_model: "quote_only",
      dimension: "none",
      inspection_mode: "optional",
      inspection_type: "workshop_diagnostic",
      warranty_days: 7,
      aliases: [{ alias: "car ac", language: "en" }, { alias: "ac for motor", language: "pcm" }],
      type_slugs: ["sedan", "suv", "luxury", "van-bus", "truck"]
    },
    {
      slug: "brakes-and-suspension",
      quantity_mode: "none",
      name: "Brakes and suspension",
      pricing_model: "quote_only",
      dimension: "none",
      inspection_mode: "required",
      inspection_type: "workshop_diagnostic",
      itemized_quote_required: true,
      warranty_days: 7,
      aliases: [{ alias: "brakes", language: "en" }, { alias: "shock", language: "pcm" }],
      type_slugs: ["sedan", "suv", "luxury", "van-bus", "truck", "motorcycle"]
    },
    {
      slug: "tyres-and-wheels",
      quantity_mode: "count",
      unit_singular: "tyre",
      unit_plural: "tyres",
      suggested_min: 1,
      suggested_max: 8,
      name: "Tyres and wheels",
      pricing_model: "per_unit",
      dimension: "units",
      unit_label: "tyres",
      default_bands: [
        { dimMin: 1, dimMax: 8, basis: "per_unit", priceMinor: 8e5, currency: "NGN" }
      ],
      inspection_mode: "none",
      aliases: [{ alias: "tyre", language: "en" }, { alias: "wheel", language: "en" }],
      type_slugs: ["sedan", "suv", "luxury", "van-bus", "truck", "motorcycle"]
    },
    {
      slug: "car-wash-and-detailing",
      quantity_mode: "count",
      unit_singular: "vehicle",
      unit_plural: "vehicles",
      suggested_min: 1,
      suggested_max: 3,
      name: "Car wash and detailing",
      pricing_model: "flat",
      dimension: "none",
      default_bands: [
        { dimMin: 1, dimMax: 1, basis: "total", priceMinor: 8e5, currency: "NGN" }
      ],
      allow_custom_bands: false,
      inspection_mode: "none",
      aliases: [{ alias: "car wash", language: "en" }, { alias: "wash motor", language: "pcm" }],
      type_slugs: ["sedan", "suv", "luxury", "van-bus", "truck", "motorcycle"]
    },
    {
      slug: "towing",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 1,
      suggested_max: 12,
      name: "Towing",
      pricing_model: "per_unit",
      dimension: "hours",
      default_bands: [
        { dimMin: 1, dimMax: 12, basis: "per_unit", priceMinor: 5e6, currency: "NGN" }
      ],
      default_lead_time_hours: 1,
      inspection_mode: "none",
      aliases: [{ alias: "tow", language: "en" }, { alias: "towing", language: "pcm" }],
      type_slugs: ["sedan", "suv", "luxury", "van-bus", "truck", "motorcycle"]
    },
    {
      slug: "car-rental-with-driver",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 2,
      suggested_max: 12,
      name: "Car rental with driver",
      description: "Hourly or daily hire with a driver. Handover check and a security deposit. Not a paid pre-sale inspection.",
      pricing_model: "per_unit",
      dimension: "hours",
      min_value: 2,
      default_bands: [
        { dimMin: 2, dimMax: 12, basis: "per_unit", priceMinor: 8e6, currency: "NGN", label: "Hourly" }
      ],
      inspection_mode: "none",
      handover_check: true,
      security_deposit: true,
      default_lead_time_hours: 12,
      aliases: [
        { alias: "hourly with driver", language: "en" },
        { alias: "daily with driver", language: "en" },
        { alias: "wedding car", language: "en" },
        { alias: "hire driver", language: "pcm" }
      ],
      type_slugs: ["sedan", "suv", "luxury", "van-bus", "truck"],
      attributes: [
        {
          key: "rental_basis",
          label: "Hourly or daily",
          type: "select",
          required: true,
          applies_to: "need",
          options: ["hourly", "daily"],
          sort: 0
        }
      ]
    },
    {
      slug: "airport-transfer",
      quantity_mode: "count",
      unit_singular: "passenger",
      unit_plural: "passengers",
      suggested_min: 1,
      suggested_max: 4,
      name: "Airport transfer",
      pricing_model: "flat",
      dimension: "none",
      default_bands: [
        { dimMin: 1, dimMax: 1, basis: "total", priceMinor: 28e5, currency: "NGN" }
      ],
      allow_custom_bands: false,
      inspection_mode: "none",
      handover_check: true,
      security_deposit: true,
      default_lead_time_hours: 6,
      aliases: [{ alias: "airport", language: "en" }, { alias: "pickup", language: "en" }],
      type_slugs: ["sedan", "suv", "luxury", "van-bus"]
    },
    {
      slug: "self-drive-car-rental",
      quantity_mode: "count",
      unit_singular: "day",
      unit_plural: "days",
      suggested_min: 1,
      suggested_max: 30,
      name: "Self-drive car rental",
      description: "You drive. Handover check and a security deposit. Not a paid pre-sale inspection.",
      pricing_model: "per_unit",
      dimension: "units",
      unit_label: "days",
      min_value: 1,
      default_bands: [
        { dimMin: 1, dimMax: 30, basis: "per_unit", priceMinor: 35e5, currency: "NGN" }
      ],
      inspection_mode: "none",
      handover_check: true,
      security_deposit: true,
      aliases: [{ alias: "self drive", language: "en" }, { alias: "drive yourself", language: "en" }],
      type_slugs: ["sedan", "suv", "luxury", "van-bus"]
    }
  ]
};

// packages/catalog/dist/seeds/beauty-at-home.json
var beauty_at_home_default = {
  category_slug: "beauty-at-home",
  quantity_mode: "count",
  unit_singular: "person",
  unit_plural: "people",
  category_name: "Beauty at home",
  type_label: "Occasion",
  types: [
    {
      slug: "bridal",
      name: "Bridal",
      aliases: [],
      status: "active",
      sort: 0,
      attributes: []
    },
    {
      slug: "everyday",
      name: "Everyday",
      aliases: [],
      status: "active",
      sort: 1,
      attributes: []
    },
    {
      slug: "photoshoot",
      name: "Photoshoot",
      aliases: [],
      status: "active",
      sort: 2,
      attributes: []
    }
  ],
  services: [
    {
      slug: "makeup",
      quantity_mode: "count",
      unit_singular: "person",
      unit_plural: "people",
      suggested_min: 1,
      suggested_max: 6,
      name: "Makeup",
      pricing_model: "flat",
      dimension: "items",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 25e5,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 1,
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "bridal",
        "everyday",
        "photoshoot"
      ],
      attributes: []
    },
    {
      slug: "hair",
      quantity_mode: "count",
      unit_singular: "person",
      unit_plural: "people",
      suggested_min: 1,
      suggested_max: 6,
      name: "Hair styling",
      pricing_model: "flat",
      dimension: "items",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 18e5,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 2,
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "hair do",
          language: "pcm"
        }
      ],
      type_slugs: [
        "bridal",
        "everyday",
        "photoshoot"
      ],
      attributes: []
    },
    {
      slug: "gele",
      quantity_mode: "count",
      unit_singular: "person",
      unit_plural: "people",
      suggested_min: 1,
      suggested_max: 10,
      name: "Gele tying",
      pricing_model: "flat",
      dimension: "items",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 12e5,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 3,
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "gele",
          language: "yo"
        },
        {
          alias: "head tie",
          language: "en"
        }
      ],
      type_slugs: [
        "bridal",
        "everyday",
        "photoshoot"
      ],
      attributes: []
    },
    {
      slug: "nails",
      quantity_mode: "count",
      unit_singular: "person",
      unit_plural: "people",
      suggested_min: 1,
      suggested_max: 4,
      name: "Nails",
      pricing_model: "flat",
      dimension: "items",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 8e5,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 4,
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 12,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "bridal",
        "everyday",
        "photoshoot"
      ],
      attributes: []
    },
    {
      slug: "lashes",
      quantity_mode: "count",
      unit_singular: "person",
      unit_plural: "people",
      suggested_min: 1,
      suggested_max: 4,
      name: "Lashes",
      pricing_model: "flat",
      dimension: "items",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 15e5,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 5,
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 12,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "bridal",
        "everyday",
        "photoshoot"
      ],
      attributes: []
    },
    {
      slug: "barbing",
      quantity_mode: "count",
      unit_singular: "person",
      unit_plural: "people",
      suggested_min: 1,
      suggested_max: 4,
      name: "Barbing / Haircut",
      pricing_model: "flat",
      dimension: "items",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 5e5,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 6,
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 6,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "haircut",
          language: "en"
        },
        {
          alias: "hair cut",
          language: "en"
        },
        {
          alias: "barber",
          language: "en"
        },
        {
          alias: "barbing",
          language: "pcm"
        },
        {
          alias: "shape up",
          language: "en"
        },
        {
          alias: "low cut",
          language: "en"
        }
      ],
      type_slugs: [
        "bridal",
        "everyday",
        "photoshoot"
      ],
      attributes: []
    }
  ],
  attributes: [],
  aliases: []
};

// packages/catalog/dist/seeds/car-hire.json
var car_hire_default = {
  category_slug: "car-hire",
  quantity_mode: "none",
  category_name: "Car hire",
  type_label: "Vehicle type",
  status: "archived",
  redirect_slug: "auto-services",
  aliases: [
    { alias: "car hire", language: "en" },
    { alias: "car hire with driver", language: "en" }
  ],
  types: [
    {
      slug: "sedan",
      name: "Sedan",
      aliases: [],
      status: "active",
      sort: 0,
      attributes: []
    },
    {
      slug: "suv",
      name: "SUV",
      aliases: [],
      status: "active",
      sort: 1,
      attributes: []
    },
    {
      slug: "luxury",
      name: "Luxury",
      aliases: [],
      status: "active",
      sort: 2,
      attributes: []
    },
    {
      slug: "van-bus",
      name: "Van / bus",
      aliases: [],
      status: "active",
      sort: 3,
      attributes: []
    }
  ],
  services: [
    {
      slug: "hourly-with-driver",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 2,
      suggested_max: 12,
      name: "Hourly with driver",
      pricing_model: "per_unit",
      dimension: "hours",
      min_value: 2,
      default_bands: [
        {
          dimMin: 1,
          dimMax: 24,
          basis: "per_unit",
          priceMinor: 8e6,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 1,
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 12,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "sedan",
        "suv",
        "luxury",
        "van-bus"
      ],
      attributes: []
    },
    {
      slug: "daily-with-driver",
      quantity_mode: "count",
      unit_singular: "day",
      unit_plural: "days",
      suggested_min: 1,
      suggested_max: 7,
      name: "Daily with driver",
      pricing_model: "flat",
      dimension: "hours",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 45e6,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 2,
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "sedan",
        "suv",
        "luxury",
        "van-bus"
      ],
      attributes: []
    },
    {
      slug: "airport-transfer",
      quantity_mode: "count",
      unit_singular: "passenger",
      unit_plural: "passengers",
      suggested_min: 1,
      suggested_max: 4,
      name: "Airport transfer",
      pricing_model: "flat",
      dimension: "none",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 28e5,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 3,
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 6,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "pickup",
          language: "en"
        }
      ],
      type_slugs: [
        "sedan",
        "suv",
        "luxury",
        "van-bus"
      ],
      attributes: []
    },
    {
      slug: "wedding-car",
      quantity_mode: "count",
      unit_singular: "vehicle",
      unit_plural: "vehicles",
      suggested_min: 1,
      suggested_max: 3,
      name: "Wedding car",
      pricing_model: "flat",
      dimension: "none",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 65e6,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 4,
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "luxury",
        "sedan"
      ],
      attributes: []
    }
  ],
  attributes: []
};

// packages/catalog/dist/seeds/carpentry.json
var carpentry_default = {
  category_slug: "carpentry",
  quantity_mode: "count",
  unit_singular: "item",
  unit_plural: "items",
  category_name: "Carpentry and Interior Finishing",
  type_label: "Site type",
  status: "active",
  vendor_requirements: [
    { key: "verified_id", label: "Verified ID" },
    { key: "passport_photo", label: "Passport photo" },
    { key: "address_verification", label: "Address verification" },
    { key: "guarantor", label: "Guarantor or referee" },
    { key: "trade_evidence", label: "Trade evidence" }
  ],
  aliases: [
    { alias: "carpenter", language: "en" },
    { alias: "furniture", language: "en" },
    { alias: "capinta", language: "pcm" },
    { alias: "gbena", language: "yo" }
  ],
  types: [
    { slug: "residential", name: "Residential", aliases: [{ alias: "home", language: "en" }], status: "active", sort: 0, attributes: [] },
    { slug: "commercial", name: "Commercial", aliases: [{ alias: "office fit out", language: "en" }], status: "active", sort: 1, attributes: [] }
  ],
  services: [
    {
      slug: "custom-furniture",
      quantity_mode: "count",
      unit_singular: "piece",
      unit_plural: "pieces",
      suggested_min: 1,
      suggested_max: 10,
      name: "Custom furniture",
      description: "Beds, wardrobes, and tables. A site visit and measurement come first.",
      pricing_model: "quote_only",
      dimension: "units",
      inspection_mode: "required",
      inspection_type: "site_measure",
      inspection_fee_bounds: [
        { location_tier: "default", min_minor: 5e5, max_minor: 3e6, default_minor: 1e6 }
      ],
      itemized_quote_required: true,
      warranty_days: 7,
      milestone_template: [
        { slug: "materials", name: "Materials", sort: 0 },
        { slug: "progress", name: "Progress", sort: 1 },
        { slug: "completion", name: "Completion", sort: 2 }
      ],
      aliases: [{ alias: "wardrobe", language: "en" }, { alias: "bed frame", language: "en" }, { alias: "furniture man", language: "pcm" }],
      type_slugs: ["residential", "commercial"]
    },
    {
      slug: "kitchen-cabinets",
      quantity_mode: "none",
      name: "Kitchen cabinets",
      pricing_model: "quote_only",
      dimension: "units",
      inspection_mode: "required",
      inspection_type: "site_measure",
      itemized_quote_required: true,
      warranty_days: 7,
      milestone_template: [
        { slug: "materials", name: "Materials", sort: 0 },
        { slug: "progress", name: "Progress", sort: 1 },
        { slug: "completion", name: "Completion", sort: 2 }
      ],
      aliases: [{ alias: "kitchen cabinet", language: "en" }],
      type_slugs: ["residential", "commercial"]
    },
    {
      slug: "pop-and-ceilings",
      quantity_mode: "count",
      unit_singular: "square metre",
      unit_plural: "square metres",
      suggested_min: 10,
      suggested_max: 200,
      name: "POP and ceilings",
      pricing_model: "quote_only",
      dimension: "sqm",
      dimension_label: "Square metres",
      inspection_mode: "required",
      inspection_type: "site_measure",
      itemized_quote_required: true,
      milestone_template: [
        { slug: "materials", name: "Materials", sort: 0 },
        { slug: "progress", name: "Progress", sort: 1 },
        { slug: "completion", name: "Completion", sort: 2 }
      ],
      aliases: [{ alias: "pop", language: "en" }, { alias: "ceiling", language: "en" }],
      type_slugs: ["residential", "commercial"]
    },
    {
      slug: "painting",
      quantity_mode: "count",
      unit_singular: "square metre",
      unit_plural: "square metres",
      suggested_min: 10,
      suggested_max: 500,
      name: "Painting",
      pricing_model: "per_unit",
      dimension: "sqm",
      dimension_label: "Square metres",
      default_bands: [
        { dimMin: 1, dimMax: 500, basis: "per_unit", priceMinor: 15e4, currency: "NGN" }
      ],
      inspection_mode: "required",
      inspection_type: "site_measure",
      milestone_template: [
        { slug: "materials", name: "Materials", sort: 0 },
        { slug: "progress", name: "Progress", sort: 1 },
        { slug: "completion", name: "Completion", sort: 2 }
      ],
      aliases: [{ alias: "painter", language: "en" }, { alias: "paint house", language: "pcm" }],
      type_slugs: ["residential", "commercial"]
    },
    {
      slug: "doors-and-frames",
      quantity_mode: "count",
      unit_singular: "door",
      unit_plural: "doors",
      suggested_min: 1,
      suggested_max: 20,
      name: "Doors and frames",
      pricing_model: "per_unit",
      dimension: "units",
      default_bands: [
        { dimMin: 1, dimMax: 20, basis: "per_unit", priceMinor: 45e5, currency: "NGN" }
      ],
      inspection_mode: "required",
      inspection_type: "site_measure",
      milestone_template: [
        { slug: "materials", name: "Materials", sort: 0 },
        { slug: "progress", name: "Progress", sort: 1 },
        { slug: "completion", name: "Completion", sort: 2 }
      ],
      aliases: [{ alias: "door", language: "en" }],
      type_slugs: ["residential", "commercial"]
    },
    {
      slug: "wall-panelling",
      quantity_mode: "count",
      unit_singular: "square metre",
      unit_plural: "square metres",
      suggested_min: 5,
      suggested_max: 100,
      name: "Wall panelling",
      pricing_model: "quote_only",
      dimension: "sqm",
      inspection_mode: "required",
      inspection_type: "site_measure",
      milestone_template: [
        { slug: "materials", name: "Materials", sort: 0 },
        { slug: "progress", name: "Progress", sort: 1 },
        { slug: "completion", name: "Completion", sort: 2 }
      ],
      aliases: [{ alias: "panelling", language: "en" }, { alias: "wall panel", language: "en" }],
      type_slugs: ["residential", "commercial"]
    },
    {
      slug: "flooring",
      quantity_mode: "count",
      unit_singular: "square metre",
      unit_plural: "square metres",
      suggested_min: 10,
      suggested_max: 400,
      name: "Flooring",
      pricing_model: "per_unit",
      dimension: "sqm",
      default_bands: [
        { dimMin: 1, dimMax: 400, basis: "per_unit", priceMinor: 8e5, currency: "NGN" }
      ],
      inspection_mode: "required",
      inspection_type: "site_measure",
      milestone_template: [
        { slug: "materials", name: "Materials", sort: 0 },
        { slug: "progress", name: "Progress", sort: 1 },
        { slug: "completion", name: "Completion", sort: 2 }
      ],
      aliases: [{ alias: "floor", language: "en" }, { alias: "tiles", language: "en" }],
      type_slugs: ["residential", "commercial"]
    }
  ]
};

// packages/catalog/dist/seeds/events.json
var events_default = {
  category_slug: "events",
  quantity_mode: "count",
  unit_singular: "guest",
  unit_plural: "guests",
  category_name: "Events",
  type_label: "Event type",
  types: [
    {
      slug: "birthday",
      name: "Birthday",
      aliases: [],
      status: "active",
      sort: 0,
      attributes: []
    },
    {
      slug: "wedding",
      name: "Wedding",
      aliases: [],
      status: "active",
      sort: 1,
      attributes: []
    },
    {
      slug: "corporate",
      name: "Corporate",
      aliases: [],
      status: "active",
      sort: 2,
      attributes: []
    },
    {
      slug: "naming-ceremony",
      name: "Naming ceremony",
      aliases: [],
      status: "active",
      sort: 3,
      attributes: []
    },
    {
      slug: "burial-funeral",
      name: "Burial / funeral",
      aliases: [],
      status: "active",
      sort: 4,
      attributes: []
    },
    {
      slug: "anniversary",
      name: "Anniversary",
      aliases: [],
      status: "active",
      sort: 5,
      attributes: []
    },
    {
      slug: "graduation",
      name: "Graduation",
      aliases: [],
      status: "active",
      sort: 6,
      attributes: []
    },
    {
      slug: "religious",
      name: "Religious",
      aliases: [],
      status: "active",
      sort: 7,
      attributes: []
    },
    {
      slug: "product-launch",
      name: "Product launch",
      aliases: [],
      status: "active",
      sort: 8,
      attributes: []
    },
    {
      slug: "private-party",
      name: "Private party",
      aliases: [],
      status: "active",
      sort: 9,
      attributes: []
    }
  ],
  services: [
    {
      slug: "catering",
      quantity_mode: "count",
      unit_singular: "guest",
      unit_plural: "guests",
      suggested_min: 50,
      suggested_max: 250,
      name: "Catering",
      description: "",
      status: "active",
      sort: 1,
      pricing_model: "banded",
      dimension: "guests",
      min_value: 50,
      max_value: 250,
      step: 1,
      default_bands: [
        {
          dimMin: 50,
          dimMax: 99,
          basis: "per_unit",
          priceMinor: 65e4,
          currency: "NGN",
          label: "50-99 guests"
        },
        {
          dimMin: 100,
          dimMax: 150,
          basis: "per_unit",
          priceMinor: 6e5,
          currency: "NGN",
          label: "100-150 guests"
        },
        {
          dimMin: 151,
          dimMax: 250,
          basis: "per_unit",
          priceMinor: 55e4,
          currency: "NGN",
          label: "151-250 guests"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "jollof",
          language: "pcm"
        },
        {
          alias: "jollof rice",
          language: "en"
        }
      ],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "small-chops",
      quantity_mode: "count",
      unit_singular: "guest",
      unit_plural: "guests",
      suggested_min: 50,
      suggested_max: 200,
      name: "Small chops",
      description: "",
      status: "active",
      sort: 2,
      pricing_model: "banded",
      dimension: "guests",
      step: 1,
      default_bands: [
        {
          dimMin: 100,
          dimMax: 150,
          basis: "total",
          priceMinor: 35e6,
          currency: "NGN",
          label: "100-150 guests"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "small chops",
          language: "en"
        },
        {
          alias: "smallchops",
          language: "pcm"
        }
      ],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "cakes",
      quantity_mode: "count",
      unit_singular: "cake",
      unit_plural: "cakes",
      suggested_min: 1,
      suggested_max: 5,
      name: "Cakes",
      description: "",
      status: "active",
      sort: 3,
      pricing_model: "per_unit",
      dimension: "items",
      step: 1,
      default_bands: [
        {
          dimMin: 1,
          dimMax: 500,
          basis: "per_unit",
          priceMinor: 25e5,
          currency: "NGN"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "drinks-bar",
      quantity_mode: "count",
      unit_singular: "guest",
      unit_plural: "guests",
      suggested_min: 50,
      suggested_max: 300,
      name: "Drinks & bar",
      description: "",
      status: "active",
      sort: 4,
      pricing_model: "banded",
      dimension: "guests",
      step: 1,
      default_bands: [
        {
          dimMin: 50,
          dimMax: 9999,
          basis: "per_unit",
          priceMinor: 35e4,
          currency: "NGN",
          label: "Per guest"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "photography",
      quantity_mode: "none",
      name: "Photography",
      description: "",
      status: "active",
      sort: 5,
      pricing_model: "package",
      dimension: "none",
      step: 1,
      default_bands: [],
      packages: [
        {
          slug: "silver",
          name: "Silver",
          priceMinor: 18e6,
          currency: "NGN",
          inclusions: ["4 hours", "200 edited photos"]
        },
        {
          slug: "gold",
          name: "Gold",
          priceMinor: 32e6,
          currency: "NGN",
          inclusions: ["8 hours", "400 edited photos"]
        }
      ],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "videography",
      quantity_mode: "none",
      name: "Videography",
      description: "",
      status: "active",
      sort: 6,
      pricing_model: "flat",
      dimension: "none",
      step: 1,
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 25e6,
          currency: "NGN",
          label: "Full day"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "mc",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 1,
      suggested_max: 8,
      name: "MC / compere",
      description: "",
      status: "active",
      sort: 7,
      pricing_model: "flat",
      dimension: "hours",
      step: 1,
      default_bands: [
        {
          dimMin: 1,
          dimMax: 8,
          basis: "total",
          priceMinor: 15e6,
          currency: "NGN",
          label: "Up to 8 hours"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "dj",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 4,
      suggested_max: 10,
      name: "DJ",
      description: "",
      status: "active",
      sort: 8,
      pricing_model: "per_unit",
      dimension: "hours",
      min_value: 4,
      step: 1,
      default_bands: [
        {
          dimMin: 1,
          dimMax: 24,
          basis: "per_unit",
          priceMinor: 6e6,
          currency: "NGN",
          label: "Per hour"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "live-band",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 1,
      suggested_max: 6,
      name: "Live band",
      description: "",
      status: "active",
      sort: 9,
      pricing_model: "quote_only",
      dimension: "hours",
      step: 1,
      default_bands: [],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "decor",
      quantity_mode: "count",
      unit_singular: "guest",
      unit_plural: "guests",
      suggested_min: 50,
      suggested_max: 150,
      name: "Decor",
      description: "",
      status: "active",
      sort: 10,
      pricing_model: "banded",
      dimension: "guests",
      step: 1,
      default_bands: [
        {
          dimMin: 50,
          dimMax: 150,
          basis: "total",
          priceMinor: 45e6,
          currency: "NGN",
          label: "50-150 guests"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "makeup-gele",
      quantity_mode: "count",
      unit_singular: "person",
      unit_plural: "people",
      suggested_min: 1,
      suggested_max: 20,
      name: "Makeup & gele",
      description: "",
      status: "active",
      sort: 11,
      pricing_model: "per_unit",
      dimension: "items",
      step: 1,
      default_bands: [
        {
          dimMin: 1,
          dimMax: 20,
          basis: "per_unit",
          priceMinor: 45e5,
          currency: "NGN",
          label: "Per person"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "gele",
          language: "yo"
        },
        {
          alias: "makeup",
          language: "en"
        }
      ],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "canopy-chairs-tables",
      quantity_mode: "count",
      unit_singular: "guest",
      unit_plural: "guests",
      suggested_min: 50,
      suggested_max: 200,
      name: "Canopy, chairs & tables",
      description: "",
      status: "active",
      sort: 12,
      pricing_model: "banded",
      dimension: "guests",
      step: 1,
      default_bands: [
        {
          dimMin: 50,
          dimMax: 200,
          basis: "per_unit",
          priceMinor: 8e5,
          currency: "NGN",
          label: "Per guest capacity"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "event-planning",
      quantity_mode: "none",
      name: "Event planning",
      description: "",
      status: "active",
      sort: 13,
      pricing_model: "quote_only",
      dimension: "none",
      step: 1,
      default_bands: [],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "ushers",
      quantity_mode: "count",
      unit_singular: "usher",
      unit_plural: "ushers",
      suggested_min: 2,
      suggested_max: 20,
      name: "Ushers",
      description: "",
      status: "active",
      sort: 14,
      pricing_model: "per_unit",
      dimension: "guards",
      step: 1,
      default_bands: [
        {
          dimMin: 2,
          dimMax: 50,
          basis: "per_unit",
          priceMinor: 25e5,
          currency: "NGN",
          label: "Per usher"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "sound-lighting",
      quantity_mode: "none",
      name: "Sound & lighting",
      description: "",
      status: "active",
      sort: 15,
      pricing_model: "flat",
      dimension: "none",
      step: 1,
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 12e6,
          currency: "NGN",
          label: "Standard package"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    },
    {
      slug: "venue",
      quantity_mode: "count",
      unit_singular: "guest",
      unit_plural: "guests",
      suggested_min: 50,
      suggested_max: 300,
      name: "Venue",
      description: "",
      status: "active",
      sort: 16,
      pricing_model: "quote_only",
      dimension: "guests",
      step: 1,
      default_bands: [],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "birthday",
        "wedding",
        "corporate",
        "naming-ceremony",
        "burial-funeral",
        "anniversary",
        "graduation",
        "religious",
        "product-launch",
        "private-party"
      ],
      attributes: []
    }
  ],
  attributes: [
    {
      key: "event_date",
      label: "Event date",
      type: "date",
      required: true,
      applies_to: "need",
      sort: 0
    }
  ],
  aliases: [
    {
      alias: "owambe",
      language: "yo"
    },
    {
      alias: "party",
      language: "en"
    }
  ]
};

// packages/catalog/dist/seeds/home-care.json
var home_care_default = {
  category_slug: "home-care",
  quantity_mode: "count",
  unit_singular: "unit",
  unit_plural: "units",
  category_name: "Home care",
  type_label: "Property type",
  status: "active",
  vendor_requirements: [
    { key: "verified_id", label: "Verified ID" },
    { key: "passport_photo", label: "Passport photo" },
    { key: "address_verification", label: "Address verification" },
    { key: "guarantor", label: "Guarantor or referee" },
    { key: "trade_evidence", label: "Trade evidence" }
  ],
  types: [
    { slug: "apartment", name: "Apartment", aliases: [{ alias: "flat", language: "en" }], status: "active", sort: 0, attributes: [] },
    { slug: "house", name: "House", aliases: [{ alias: "duplex", language: "en" }], status: "active", sort: 1, attributes: [] },
    { slug: "office", name: "Office", aliases: [], status: "active", sort: 2, attributes: [] },
    { slug: "estate", name: "Estate", aliases: [{ alias: "estate", language: "en" }], status: "active", sort: 3, attributes: [] },
    { slug: "commercial", name: "Commercial", aliases: [{ alias: "shop", language: "en" }], status: "active", sort: 4, attributes: [] }
  ],
  services: [
    {
      slug: "deep-cleaning",
      quantity_mode: "count",
      unit_singular: "bedroom",
      unit_plural: "bedrooms",
      suggested_min: 1,
      suggested_max: 6,
      name: "Deep cleaning",
      description: "Fixed-price cleaning for a home or office.",
      pricing_model: "banded",
      dimension: "units",
      dimension_label: "Bedrooms",
      default_bands: [
        { dimMin: 1, dimMax: 3, basis: "total", priceMinor: 45e5, currency: "NGN" },
        { dimMin: 4, dimMax: 6, basis: "total", priceMinor: 75e5, currency: "NGN" }
      ],
      inspection_mode: "none",
      requires_inspection: false,
      aliases: [
        { alias: "cleaner", language: "en" },
        { alias: "cleaning", language: "en" },
        { alias: "clean house", language: "pcm" },
        { alias: "imototo", language: "yo" }
      ],
      type_slugs: ["apartment", "house", "office", "estate", "commercial"]
    },
    {
      slug: "laundry",
      quantity_mode: "count",
      unit_singular: "item",
      unit_plural: "items",
      suggested_min: 5,
      suggested_max: 100,
      name: "Laundry",
      description: "Wash and fold, priced per item.",
      pricing_model: "per_unit",
      dimension: "items",
      default_bands: [
        { dimMin: 1, dimMax: 100, basis: "per_unit", priceMinor: 15e4, currency: "NGN" }
      ],
      inspection_mode: "none",
      aliases: [
        { alias: "laundry", language: "en" },
        { alias: "wash clothes", language: "pcm" },
        { alias: "fo aso", language: "yo" }
      ],
      type_slugs: ["apartment", "house", "office", "estate"]
    },
    {
      slug: "ac-servicing",
      quantity_mode: "count",
      unit_singular: "unit",
      unit_plural: "units",
      suggested_min: 1,
      suggested_max: 10,
      name: "AC servicing",
      description: "Routine service for a working air conditioner. Repairs are a separate service.",
      pricing_model: "per_unit",
      dimension: "units",
      unit_label: "units",
      default_bands: [
        { dimMin: 1, dimMax: 10, basis: "per_unit", priceMinor: 12e5, currency: "NGN" }
      ],
      inspection_mode: "none",
      common_jobs: [
        { slug: "one-unit-service", name: "Service 1 unit", price_minor: 12e5, currency: "NGN" }
      ],
      aliases: [
        { alias: "ac service", language: "en" },
        { alias: "service ac", language: "pcm" },
        { alias: "ac servicing", language: "yo" }
      ],
      type_slugs: ["apartment", "house", "office", "estate", "commercial"]
    },
    {
      slug: "fumigation",
      quantity_mode: "count",
      unit_singular: "room",
      unit_plural: "rooms",
      suggested_min: 1,
      suggested_max: 8,
      name: "Fumigation",
      pricing_model: "flat",
      dimension: "none",
      default_bands: [
        { dimMin: 1, dimMax: 1, basis: "total", priceMinor: 35e5, currency: "NGN" }
      ],
      allow_custom_bands: false,
      inspection_mode: "none",
      aliases: [
        { alias: "fumigation", language: "en" },
        { alias: "pest control", language: "en" }
      ],
      type_slugs: ["apartment", "house", "office", "estate", "commercial"]
    },
    {
      slug: "ac-repair",
      quantity_mode: "count",
      unit_singular: "unit",
      unit_plural: "units",
      suggested_min: 1,
      suggested_max: 5,
      name: "AC repair",
      description: "Fix an air conditioner that is not cooling. This is not a routine service.",
      pricing_model: "quote_only",
      dimension: "units",
      inspection_mode: "required",
      inspection_type: "home_visit",
      inspection_fee_bounds: [
        { location_tier: "default", min_minor: 3e5, max_minor: 15e5, default_minor: 5e5 }
      ],
      itemized_quote_required: true,
      warranty_days: 7,
      aliases: [
        { alias: "ac repair", language: "en" },
        { alias: "ac no cool", language: "pcm" },
        { alias: "ac ti baje", language: "yo" }
      ],
      type_slugs: ["apartment", "house", "office", "estate", "commercial"],
      attributes: [
        { key: "problem", label: "What is wrong", type: "text", required: true, applies_to: "need", sort: 0 }
      ]
    },
    {
      slug: "refrigerator-freezer-repair",
      quantity_mode: "count",
      unit_singular: "appliance",
      unit_plural: "appliances",
      suggested_min: 1,
      suggested_max: 3,
      name: "Refrigerator and freezer repair",
      pricing_model: "quote_only",
      dimension: "units",
      inspection_mode: "required",
      inspection_type: "home_visit",
      inspection_fee_bounds: [
        { location_tier: "default", min_minor: 3e5, max_minor: 15e5, default_minor: 5e5 }
      ],
      itemized_quote_required: true,
      warranty_days: 7,
      aliases: [
        { alias: "fridge", language: "en" },
        { alias: "freezer", language: "en" },
        { alias: "firiji", language: "pcm" },
        { alias: "firiji", language: "yo" }
      ],
      type_slugs: ["apartment", "house", "office", "estate", "commercial"]
    },
    {
      slug: "plumbing",
      quantity_mode: "none",
      name: "Plumbing",
      description: "Leaks, blockages, and pipe work at the buyer's place.",
      pricing_model: "quote_only",
      dimension: "none",
      inspection_mode: "required",
      inspection_type: "home_visit",
      inspection_fee_bounds: [
        { location_tier: "default", min_minor: 3e5, max_minor: 15e5, default_minor: 5e5 },
        { location_tier: "lekki", min_minor: 5e5, max_minor: 2e6, default_minor: 8e5 }
      ],
      itemized_quote_required: true,
      warranty_days: 7,
      aliases: [
        { alias: "plumber", language: "en" },
        { alias: "plumbing", language: "en" },
        { alias: "plomba", language: "pcm" },
        { alias: "plumba", language: "pcm" },
        { alias: "olutun omi", language: "yo" }
      ],
      type_slugs: ["apartment", "house", "office", "estate", "commercial"],
      attributes: [
        { key: "problem", label: "What is wrong", type: "text", required: true, applies_to: "need", sort: 0 }
      ]
    },
    {
      slug: "electrical",
      quantity_mode: "none",
      name: "Electrical",
      pricing_model: "quote_only",
      dimension: "none",
      inspection_mode: "required",
      inspection_type: "home_visit",
      inspection_fee_bounds: [
        { location_tier: "default", min_minor: 3e5, max_minor: 2e6, default_minor: 7e5 }
      ],
      itemized_quote_required: true,
      warranty_days: 7,
      regulated: true,
      required_documents: ["Electrical trade evidence"],
      aliases: [
        { alias: "electrician", language: "en" },
        { alias: "elect", language: "pcm" },
        { alias: "olutun ina", language: "yo" }
      ],
      type_slugs: ["apartment", "house", "office", "estate", "commercial"]
    },
    {
      slug: "solar-inverter",
      quantity_mode: "count",
      unit_singular: "unit",
      unit_plural: "units",
      suggested_min: 1,
      suggested_max: 4,
      name: "Solar and inverter",
      pricing_model: "quote_only",
      dimension: "units",
      inspection_mode: "required",
      inspection_type: "home_visit",
      inspection_fee_bounds: [
        { location_tier: "default", min_minor: 5e5, max_minor: 25e5, default_minor: 1e6 }
      ],
      itemized_quote_required: true,
      warranty_days: 7,
      aliases: [
        { alias: "solar", language: "en" },
        { alias: "inverter", language: "en" },
        { alias: "inverta", language: "pcm" }
      ],
      type_slugs: ["apartment", "house", "office", "estate", "commercial"]
    },
    {
      slug: "generator-repair-servicing",
      quantity_mode: "count",
      unit_singular: "generator",
      unit_plural: "generators",
      suggested_min: 1,
      suggested_max: 3,
      name: "Generator repair and servicing",
      pricing_model: "quote_only",
      dimension: "units",
      inspection_mode: "required",
      inspection_type: "home_visit",
      inspection_fee_bounds: [
        { location_tier: "default", min_minor: 4e5, max_minor: 2e6, default_minor: 8e5 }
      ],
      itemized_quote_required: true,
      warranty_days: 7,
      regulated: true,
      required_documents: ["Generator trade evidence"],
      aliases: [
        { alias: "generator", language: "en" },
        { alias: "gen", language: "pcm" },
        { alias: "jenereto", language: "yo" }
      ],
      type_slugs: ["apartment", "house", "office", "estate", "commercial"]
    }
  ],
  aliases: [
    { alias: "home care", language: "en" },
    { alias: "house work", language: "pcm" }
  ]
};

// packages/catalog/dist/seeds/professional-services.json
var professional_services_default = {
  category_slug: "professional-services",
  quantity_mode: "count",
  unit_singular: "hour",
  unit_plural: "hours",
  category_name: "Professional services",
  type_label: "Service line",
  types: [
    {
      slug: "legal",
      name: "Legal",
      aliases: [],
      status: "active",
      sort: 0,
      attributes: []
    },
    {
      slug: "accounting",
      name: "Accounting",
      aliases: [],
      status: "active",
      sort: 1,
      attributes: []
    },
    {
      slug: "consulting",
      name: "Consulting",
      aliases: [],
      status: "active",
      sort: 2,
      attributes: []
    },
    {
      slug: "marketing",
      name: "Marketing",
      aliases: [],
      status: "active",
      sort: 3,
      attributes: []
    }
  ],
  services: [
    {
      slug: "hourly-consultation",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 1,
      suggested_max: 8,
      name: "Hourly consultation",
      pricing_model: "per_unit",
      dimension: "hours",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 8,
          basis: "per_unit",
          priceMinor: 15e6,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 1,
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "legal",
        "accounting",
        "consulting",
        "marketing"
      ],
      attributes: []
    },
    {
      slug: "project-package",
      quantity_mode: "none",
      name: "Project package",
      pricing_model: "quote_only",
      dimension: "none",
      default_bands: [],
      packages: [],
      status: "active",
      sort: 2,
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "legal",
        "accounting",
        "consulting",
        "marketing"
      ],
      attributes: []
    }
  ],
  attributes: [],
  aliases: [
    {
      alias: "consultant",
      language: "en"
    }
  ]
};

// packages/catalog/dist/seeds/real-estate.json
var real_estate_default = {
  category_slug: "real-estate",
  quantity_mode: "count",
  unit_singular: "property",
  unit_plural: "properties",
  category_name: "Real estate",
  type_label: "Property type",
  status: "active",
  vendor_requirements: [
    { key: "verified_id", label: "Verified ID" },
    { key: "passport_photo", label: "Passport photo" },
    { key: "address_verification", label: "Address verification" },
    { key: "guarantor", label: "Guarantor or referee" },
    { key: "business_verification", label: "Business verification (CAC registration). Needed before you can offer viewings" }
  ],
  aliases: [
    { alias: "real estate", language: "en" },
    { alias: "estate agent", language: "en" },
    { alias: "house agent", language: "pcm" }
  ],
  types: [
    { slug: "apartment", name: "Apartment to rent or buy", aliases: [], status: "active", sort: 0, attributes: [] },
    { slug: "house", name: "House to rent or buy", aliases: [], status: "active", sort: 1, attributes: [] },
    { slug: "office", name: "Office or shop space", aliases: [], status: "active", sort: 2, attributes: [] },
    { slug: "land", name: "Land to buy or lease", aliases: [], status: "active", sort: 3, attributes: [] }
  ],
  services: [
    {
      slug: "property-viewing",
      quantity_mode: "count",
      unit_singular: "property",
      unit_plural: "properties",
      suggested_min: 1,
      suggested_max: 5,
      name: "Property viewing",
      description: "An agent shows you a property. You pay a viewing fee only. Do not pay rent or deposits before viewing.",
      pricing_model: "quote_only",
      dimension: "units",
      dimension_label: "Properties",
      inspection_mode: "required",
      inspection_type: "home_visit",
      aliases: [
        { alias: "house hunting", language: "en" },
        { alias: "apartment viewing", language: "en" },
        { alias: "view a flat", language: "en" },
        { alias: "view house", language: "pcm" }
      ],
      type_slugs: ["apartment", "house", "office", "land"]
    }
  ]
};

// packages/catalog/dist/seeds/security.json
var security_default = {
  category_slug: "security",
  quantity_mode: "count",
  unit_singular: "guard",
  unit_plural: "guards",
  category_name: "Security",
  type_label: "Coverage type",
  types: [
    {
      slug: "event",
      name: "Event",
      aliases: [],
      status: "active",
      sort: 0,
      attributes: []
    },
    {
      slug: "residential",
      name: "Residential",
      aliases: [],
      status: "active",
      sort: 1,
      attributes: []
    },
    {
      slug: "corporate",
      name: "Corporate",
      aliases: [],
      status: "active",
      sort: 2,
      attributes: []
    },
    {
      slug: "construction-site",
      name: "Construction site",
      aliases: [],
      status: "active",
      sort: 3,
      attributes: []
    },
    {
      slug: "vip",
      name: "VIP",
      aliases: [],
      status: "active",
      sort: 4,
      attributes: []
    }
  ],
  services: [
    {
      slug: "guards",
      quantity_mode: "count",
      unit_singular: "guard",
      unit_plural: "guards",
      suggested_min: 1,
      suggested_max: 15,
      name: "Guards",
      status: "active",
      sort: 1,
      pricing_model: "banded",
      dimension: "guards",
      min_value: 1,
      max_value: 50,
      default_bands: [
        {
          dimMin: 1,
          dimMax: 5,
          basis: "per_unit",
          priceMinor: 45e5,
          currency: "NGN"
        },
        {
          dimMin: 6,
          dimMax: 15,
          basis: "per_unit",
          priceMinor: 4e6,
          currency: "NGN"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "ma guard",
          language: "pcm"
        }
      ],
      type_slugs: [
        "event",
        "residential",
        "corporate",
        "construction-site",
        "vip"
      ],
      attributes: []
    },
    {
      slug: "bouncers",
      quantity_mode: "count",
      unit_singular: "bouncer",
      unit_plural: "bouncers",
      suggested_min: 1,
      suggested_max: 10,
      name: "Bouncers",
      status: "active",
      sort: 2,
      pricing_model: "per_unit",
      dimension: "guards",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 50,
          basis: "per_unit",
          priceMinor: 5e6,
          currency: "NGN"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "event",
        "vip"
      ],
      attributes: []
    },
    {
      slug: "cctv-monitoring",
      quantity_mode: "none",
      name: "CCTV monitoring",
      status: "active",
      sort: 3,
      pricing_model: "flat",
      dimension: "none",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 25e6,
          currency: "NGN"
        }
      ],
      packages: [],
      allow_custom_bands: false,
      requires_inspection: true,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "event",
        "residential",
        "corporate",
        "construction-site",
        "vip"
      ],
      attributes: []
    },
    {
      slug: "patrol",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 1,
      suggested_max: 24,
      name: "Patrol",
      status: "active",
      sort: 4,
      pricing_model: "per_unit",
      dimension: "hours",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 24,
          basis: "per_unit",
          priceMinor: 35e5,
          currency: "NGN"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "event",
        "residential",
        "corporate",
        "construction-site",
        "vip"
      ],
      attributes: []
    },
    {
      slug: "armed-escort",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 1,
      suggested_max: 12,
      name: "Armed escort",
      status: "active",
      sort: 5,
      pricing_model: "quote_only",
      dimension: "hours",
      default_bands: [],
      packages: [],
      allow_custom_bands: false,
      requires_inspection: true,
      default_lead_time_hours: 72,
      regulated: true,
      required_documents: [
        "Valid firearms licence",
        "Police approval letter"
      ],
      aliases: [],
      type_slugs: [
        "vip",
        "corporate"
      ],
      attributes: []
    }
  ],
  attributes: [],
  aliases: [
    {
      alias: "security",
      language: "en"
    }
  ]
};

// packages/catalog/dist/seeds/shortlets.json
var shortlets_default = {
  category_slug: "shortlets",
  quantity_mode: "count",
  unit_singular: "night",
  unit_plural: "nights",
  category_name: "Shortlets",
  type_label: "Property type",
  types: [
    {
      slug: "studio",
      name: "Studio",
      aliases: [],
      status: "active",
      sort: 0,
      attributes: []
    },
    {
      slug: "1-bed",
      name: "1 bedroom",
      aliases: [],
      status: "active",
      sort: 1,
      attributes: []
    },
    {
      slug: "2-bed",
      name: "2 bedroom",
      aliases: [],
      status: "active",
      sort: 2,
      attributes: []
    },
    {
      slug: "3-bed",
      name: "3 bedroom",
      aliases: [],
      status: "active",
      sort: 3,
      attributes: []
    },
    {
      slug: "4-plus",
      name: "4+ bedroom",
      aliases: [],
      status: "active",
      sort: 4,
      attributes: []
    },
    {
      slug: "duplex",
      name: "Duplex",
      aliases: [],
      status: "active",
      sort: 5,
      attributes: []
    },
    {
      slug: "penthouse",
      name: "Penthouse",
      aliases: [],
      status: "active",
      sort: 6,
      attributes: []
    }
  ],
  services: [
    {
      slug: "nightly",
      quantity_mode: "count",
      unit_singular: "night",
      unit_plural: "nights",
      suggested_min: 1,
      suggested_max: 30,
      name: "Nightly stay",
      description: "",
      status: "active",
      sort: 1,
      pricing_model: "banded",
      dimension: "nights",
      min_value: 1,
      max_value: 365,
      step: 1,
      default_bands: [
        {
          dimMin: 1,
          dimMax: 2,
          basis: "per_unit",
          priceMinor: 85e5,
          currency: "NGN",
          label: "1-2 nights"
        },
        {
          dimMin: 3,
          dimMax: 6,
          basis: "per_unit",
          priceMinor: 75e5,
          currency: "NGN"
        },
        {
          dimMin: 7,
          dimMax: 29,
          basis: "per_unit",
          priceMinor: 65e5,
          currency: "NGN"
        },
        {
          dimMin: 30,
          dimMax: 365,
          basis: "per_unit",
          priceMinor: 55e5,
          currency: "NGN"
        }
      ],
      packages: [],
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "studio",
        "1-bed",
        "2-bed",
        "3-bed",
        "4-plus",
        "duplex",
        "penthouse"
      ],
      attributes: []
    },
    {
      slug: "weekly",
      quantity_mode: "none",
      name: "Weekly stay",
      status: "active",
      sort: 2,
      pricing_model: "flat",
      dimension: "nights",
      default_bands: [
        {
          dimMin: 7,
          dimMax: 7,
          basis: "total",
          priceMinor: 42e6,
          currency: "NGN",
          label: "Per week"
        }
      ],
      packages: [],
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "studio",
        "1-bed",
        "2-bed",
        "3-bed",
        "4-plus",
        "duplex",
        "penthouse"
      ],
      attributes: []
    },
    {
      slug: "monthly",
      quantity_mode: "none",
      name: "Monthly stay",
      status: "active",
      sort: 3,
      pricing_model: "flat",
      dimension: "nights",
      default_bands: [
        {
          dimMin: 30,
          dimMax: 30,
          basis: "total",
          priceMinor: 15e7,
          currency: "NGN",
          label: "Per month"
        }
      ],
      packages: [],
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 48,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "studio",
        "1-bed",
        "2-bed",
        "3-bed",
        "4-plus",
        "duplex",
        "penthouse"
      ],
      attributes: []
    },
    {
      slug: "airport-pickup",
      quantity_mode: "count",
      unit_singular: "passenger",
      unit_plural: "passengers",
      suggested_min: 1,
      suggested_max: 4,
      name: "Airport pickup",
      status: "active",
      sort: 4,
      pricing_model: "flat",
      dimension: "none",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 35e5,
          currency: "NGN"
        }
      ],
      packages: [],
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 12,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "airport run",
          language: "pcm"
        }
      ],
      type_slugs: [
        "studio",
        "1-bed",
        "2-bed",
        "3-bed",
        "4-plus",
        "duplex",
        "penthouse"
      ],
      attributes: []
    },
    {
      slug: "cleaning",
      quantity_mode: "none",
      name: "Cleaning add-on",
      status: "active",
      sort: 5,
      pricing_model: "flat",
      dimension: "none",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 1,
          basis: "total",
          priceMinor: 15e5,
          currency: "NGN"
        }
      ],
      packages: [],
      allow_custom_bands: false,
      requires_inspection: false,
      default_lead_time_hours: 12,
      regulated: false,
      required_documents: [],
      aliases: [],
      type_slugs: [
        "studio",
        "1-bed",
        "2-bed",
        "3-bed",
        "4-plus",
        "duplex",
        "penthouse"
      ],
      attributes: []
    }
  ],
  attributes: [
    {
      key: "check_in",
      label: "Check-in date",
      type: "date",
      required: true,
      applies_to: "need",
      sort: 0
    }
  ],
  aliases: [
    {
      alias: "shortlet",
      language: "en"
    }
  ]
};

// packages/catalog/dist/seeds/tailoring.json
var tailoring_default = {
  category_slug: "tailoring",
  quantity_mode: "count",
  unit_singular: "piece",
  unit_plural: "pieces",
  category_name: "Tailoring and Bespoke Fashion",
  type_label: "Outfit type",
  status: "active",
  vendor_requirements: [
    { key: "verified_id", label: "Verified ID" },
    { key: "passport_photo", label: "Passport photo" },
    { key: "address_verification", label: "Address verification" },
    { key: "guarantor", label: "Guarantor or referee" },
    { key: "trade_evidence", label: "Trade evidence" }
  ],
  aliases: [
    { alias: "tailor", language: "en" },
    { alias: "fashion designer", language: "en" },
    { alias: "aso ebi", language: "yo" },
    { alias: "native", language: "pcm" }
  ],
  attributes: [
    {
      key: "fabric_supplied",
      label: "Who supplies the fabric",
      type: "select",
      required: true,
      applies_to: "need",
      options: ["customer", "vendor"],
      sort: 0
    },
    { key: "event_date", label: "Event date", type: "date", required: false, applies_to: "need", sort: 1 },
    { key: "required_delivery_date", label: "Required delivery date", type: "date", required: true, applies_to: "need", sort: 2 },
    { key: "measurements", label: "Measurements", type: "text", required: true, applies_to: "need", sort: 3 },
    { key: "reference_photos", label: "Reference photos", type: "text", required: false, applies_to: "need", sort: 4 }
  ],
  types: [
    { slug: "aso-ebi-group", name: "Aso-ebi (group)", aliases: [{ alias: "aso ebi", language: "yo" }, { alias: "owambe cloth", language: "pcm" }], status: "active", sort: 0, attributes: [] },
    { slug: "native-wear-men", name: "Native wear (men)", aliases: [{ alias: "agbada", language: "yo" }, { alias: "senator", language: "en" }], status: "active", sort: 1, attributes: [] },
    { slug: "native-wear-women", name: "Native wear (women)", aliases: [{ alias: "iro and buba", language: "yo" }], status: "active", sort: 2, attributes: [] },
    { slug: "bridal-wedding", name: "Bridal and wedding attire", aliases: [{ alias: "bridal", language: "en" }], status: "active", sort: 3, attributes: [] },
    { slug: "corporate-uniform", name: "Corporate and uniform", aliases: [{ alias: "uniform", language: "en" }], status: "active", sort: 4, attributes: [] },
    { slug: "alterations", name: "Alterations", aliases: [{ alias: "adjustment", language: "en" }], status: "active", sort: 5, attributes: [] }
  ],
  services: [
    {
      slug: "custom-tailoring",
      quantity_mode: "count",
      unit_singular: "outfit",
      unit_plural: "outfits",
      suggested_min: 1,
      suggested_max: 10,
      name: "Custom tailoring",
      pricing_model: "banded",
      dimension: "pieces",
      dimension_label: "Pieces",
      default_bands: [
        { dimMin: 1, dimMax: 2, basis: "per_unit", priceMinor: 45e5, currency: "NGN" },
        { dimMin: 3, dimMax: 10, basis: "per_unit", priceMinor: 4e6, currency: "NGN" }
      ],
      inspection_mode: "none",
      milestone_template: [
        { slug: "materials-deposit", name: "Materials deposit", sort: 0 },
        { slug: "fitting", name: "Fitting", sort: 1 },
        { slug: "delivery", name: "Delivery", sort: 2 }
      ],
      aliases: [{ alias: "sew", language: "en" }, { alias: "tailor", language: "pcm" }, { alias: "gben aso", language: "yo" }],
      type_slugs: ["aso-ebi-group", "native-wear-men", "native-wear-women", "bridal-wedding", "corporate-uniform"]
    },
    {
      slug: "alterations-and-repairs",
      quantity_mode: "count",
      unit_singular: "piece",
      unit_plural: "pieces",
      suggested_min: 1,
      suggested_max: 20,
      name: "Alterations and repairs",
      pricing_model: "per_unit",
      dimension: "pieces",
      default_bands: [
        { dimMin: 1, dimMax: 20, basis: "per_unit", priceMinor: 5e5, currency: "NGN" }
      ],
      inspection_mode: "none",
      milestone_template: [
        { slug: "materials-deposit", name: "Materials deposit", sort: 0 },
        { slug: "fitting", name: "Fitting", sort: 1 },
        { slug: "delivery", name: "Delivery", sort: 2 }
      ],
      aliases: [{ alias: "alteration", language: "en" }, { alias: "adjust cloth", language: "pcm" }],
      type_slugs: ["alterations", "native-wear-men", "native-wear-women", "corporate-uniform"]
    },
    {
      slug: "embroidery-and-beading",
      quantity_mode: "count",
      unit_singular: "piece",
      unit_plural: "pieces",
      suggested_min: 1,
      suggested_max: 20,
      name: "Embroidery and beading",
      pricing_model: "per_unit",
      dimension: "pieces",
      default_bands: [
        { dimMin: 1, dimMax: 20, basis: "per_unit", priceMinor: 15e5, currency: "NGN" }
      ],
      inspection_mode: "none",
      milestone_template: [
        { slug: "materials-deposit", name: "Materials deposit", sort: 0 },
        { slug: "fitting", name: "Fitting", sort: 1 },
        { slug: "delivery", name: "Delivery", sort: 2 }
      ],
      aliases: [{ alias: "beading", language: "en" }, { alias: "stone work", language: "pcm" }],
      type_slugs: ["aso-ebi-group", "native-wear-women", "bridal-wedding"]
    },
    {
      slug: "bulk-aso-ebi",
      quantity_mode: "count",
      unit_singular: "outfit",
      unit_plural: "outfits",
      suggested_min: 10,
      suggested_max: 100,
      name: "Bulk aso-ebi sewing",
      pricing_model: "banded",
      dimension: "pieces",
      default_bands: [
        { dimMin: 10, dimMax: 30, basis: "per_unit", priceMinor: 25e5, currency: "NGN" },
        { dimMin: 31, dimMax: 100, basis: "per_unit", priceMinor: 22e5, currency: "NGN" }
      ],
      min_value: 10,
      inspection_mode: "none",
      milestone_template: [
        { slug: "materials-deposit", name: "Materials deposit", sort: 0 },
        { slug: "fitting", name: "Fitting", sort: 1 },
        { slug: "delivery", name: "Delivery", sort: 2 }
      ],
      aliases: [{ alias: "aso ebi bulk", language: "en" }, { alias: "group sewing", language: "pcm" }],
      type_slugs: ["aso-ebi-group"]
    }
  ]
};

// packages/catalog/dist/seeds/tutors.json
var tutors_default = {
  category_slug: "tutors",
  quantity_mode: "count",
  unit_singular: "session",
  unit_plural: "sessions",
  category_name: "Tutors",
  type_label: "Level",
  types: [
    {
      slug: "primary",
      name: "Primary",
      aliases: [],
      status: "active",
      sort: 0,
      attributes: []
    },
    {
      slug: "secondary",
      name: "Secondary",
      aliases: [],
      status: "active",
      sort: 1,
      attributes: []
    },
    {
      slug: "exam-prep",
      name: "Exam prep",
      aliases: [],
      status: "active",
      sort: 2,
      attributes: []
    },
    {
      slug: "music",
      name: "Music",
      aliases: [],
      status: "active",
      sort: 3,
      attributes: []
    },
    {
      slug: "language",
      name: "Language",
      aliases: [],
      status: "active",
      sort: 4,
      attributes: []
    }
  ],
  services: [
    {
      slug: "home-lessons",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 1,
      suggested_max: 40,
      name: "Home lessons",
      pricing_model: "per_unit",
      dimension: "hours",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 40,
          basis: "per_unit",
          priceMinor: 5e5,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 1,
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 24,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "lesson",
          language: "en"
        }
      ],
      type_slugs: [
        "primary",
        "secondary",
        "exam-prep",
        "music",
        "language"
      ],
      attributes: []
    },
    {
      slug: "online-lessons",
      quantity_mode: "count",
      unit_singular: "hour",
      unit_plural: "hours",
      suggested_min: 1,
      suggested_max: 40,
      name: "Online lessons",
      pricing_model: "per_unit",
      dimension: "hours",
      default_bands: [
        {
          dimMin: 1,
          dimMax: 40,
          basis: "per_unit",
          priceMinor: 35e4,
          currency: "NGN"
        }
      ],
      packages: [],
      status: "active",
      sort: 2,
      allow_custom_bands: true,
      requires_inspection: false,
      default_lead_time_hours: 12,
      regulated: false,
      required_documents: [],
      aliases: [
        {
          alias: "zoom class",
          language: "pcm"
        }
      ],
      type_slugs: [
        "primary",
        "secondary",
        "exam-prep",
        "music",
        "language"
      ],
      attributes: []
    }
  ],
  attributes: [
    {
      key: "subject",
      label: "Subject",
      type: "text",
      required: true,
      applies_to: "need",
      sort: 0
    }
  ],
  aliases: [
    {
      alias: "teacher",
      language: "en"
    },
    {
      alias: "oluko",
      language: "yo"
    }
  ]
};

// packages/catalog/dist/seeds/index.js
var seedInputs = [
  { slug: "events", data: events_default },
  { slug: "shortlets", data: shortlets_default },
  { slug: "security", data: security_default },
  { slug: "car-hire", data: car_hire_default },
  { slug: "beauty-at-home", data: beauty_at_home_default },
  { slug: "home-care", data: home_care_default },
  { slug: "auto-services", data: auto_services_default },
  { slug: "tailoring", data: tailoring_default },
  { slug: "carpentry", data: carpentry_default },
  { slug: "professional-services", data: professional_services_default },
  { slug: "tutors", data: tutors_default },
  { slug: "real-estate", data: real_estate_default }
];
function loadSeed(slug, input) {
  const result = validateCatalogSeed(input);
  if (!result.ok || !result.seed) {
    throw new Error(`Invalid catalog seed "${slug}":
- ${result.errors.join("\n- ")}`);
  }
  return result.seed;
}
var catalogSeeds = seedInputs.map(({ slug, data }) => loadSeed(slug, data));
function listBuiltInCatalogSeeds() {
  return catalogSeeds;
}
function listCatalogSeeds() {
  return getActiveCatalog()?.seeds ?? catalogSeeds;
}
function listLiveCatalogSeeds() {
  return listCatalogSeeds().filter((seed) => seed.status === "live").map((seed) => {
    const services = seed.services.filter((s) => isServiceOffered(seed.category_slug, s.slug));
    return services.length === seed.services.length ? seed : { ...seed, services };
  });
}
function findCatalogSeedBySlug(slug) {
  return listCatalogSeeds().find((seed) => seed.category_slug === slug);
}

// packages/catalog/dist/units.js
function quantityRules(categorySlug, serviceSlug) {
  const categories = [listCatalogSeeds(), listBuiltInCatalogSeeds()].map((seeds) => seeds.find((seed) => seed.category_slug === categorySlug));
  const services = categories.map((category) => category?.services.find((service) => service.slug === serviceSlug));
  const own = services.find((service) => service?.quantity_mode ?? service?.unit_plural);
  const words = own ?? categories.find((category) => category?.quantity_mode ?? category?.unit_plural);
  const range = services.find((service) => service?.suggested_min != null || service?.suggested_max != null);
  const limits = services[0] ?? services[1];
  return {
    mode: words?.quantity_mode ?? "count",
    singular: words?.unit_singular ?? words?.unit_plural ?? null,
    plural: words?.unit_plural ?? words?.unit_singular ?? null,
    suggestedMin: range?.suggested_min ?? null,
    suggestedMax: range?.suggested_max ?? null,
    min: limits?.quantity_min ?? null,
    max: limits?.quantity_max ?? null
  };
}
function quantityPhrase(categorySlug, serviceSlug, quantity, name) {
  const label = name ?? listCatalogSeeds().find((seed) => seed.category_slug === categorySlug)?.services.find((s) => s.slug === serviceSlug)?.name ?? serviceSlug;
  const rules = quantityRules(categorySlug, serviceSlug);
  if (quantity == null || rules.mode === "none")
    return label;
  const word = quantity === 1 ? rules.singular : rules.plural;
  return word ? `${quantity} ${word} of ${label}` : `${label} \xD7 ${quantity}`;
}
function suggestedRangeText(rules) {
  const { suggestedMin, suggestedMax } = rules;
  return suggestedMin != null && suggestedMax != null && suggestedMin < suggestedMax ? `Most people choose ${suggestedMin} to ${suggestedMax}.` : "";
}
function quantityQuestion(categorySlug, serviceSlug, name) {
  const rules = quantityRules(categorySlug, serviceSlug);
  const question = rules.plural ? `How many ${rules.plural} for ${name}?` : `How many do you need for ${name}?`;
  return [question, suggestedRangeText(rules)].filter(Boolean).join(" ");
}

// packages/catalog/dist/resolve-tree.js
function buildSnapshotFromSeed(seed, version = CATALOG_STRUCTURE_VERSION) {
  const service_type_links = seed.services.flatMap((service) => service.type_slugs.map((type_slug) => ({
    service_slug: service.slug,
    type_slug
  })));
  const attributes = [
    ...seed.attributes.map((attr) => ({
      ...attr,
      scope: "category",
      scope_slug: seed.category_slug
    })),
    ...seed.types.flatMap((type) => type.attributes.map((attr) => ({
      ...attr,
      scope: "type",
      scope_slug: type.slug
    }))),
    ...seed.services.flatMap((service) => service.attributes.map((attr) => ({
      ...attr,
      scope: "service",
      scope_slug: service.slug
    })))
  ];
  const aliases = [
    ...seed.aliases.map((alias) => ({
      ...alias,
      entity: "category",
      entity_slug: seed.category_slug
    })),
    ...seed.types.flatMap((type) => type.aliases.map((alias) => ({
      ...alias,
      entity: "type",
      entity_slug: type.slug
    }))),
    ...seed.services.flatMap((service) => service.aliases.map((alias) => ({
      ...alias,
      entity: "service",
      entity_slug: service.slug
    })))
  ];
  return {
    version,
    category_slug: seed.category_slug,
    category_name: seed.category_name,
    type_label: seed.type_label,
    status: seed.status,
    redirect_slug: seed.redirect_slug,
    vendor_requirements: seed.vendor_requirements,
    types: seed.types,
    services: seed.services,
    attributes,
    aliases,
    service_type_links
  };
}

// packages/catalog/dist/match-alias.js
var ENTITY_PRIORITY = {
  service: 3,
  type: 2,
  category: 1
};
function normalizeText(input) {
  return input.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
function tokenSet(input) {
  return new Set(normalizeText(input).split(" ").filter(Boolean));
}
function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) {
      intersection += 1;
    }
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}
function matchAlias(text3, aliases) {
  const normalized = normalizeText(text3);
  if (!normalized) {
    return void 0;
  }
  const textTokens = tokenSet(normalized);
  let best;
  for (const record of aliases) {
    const aliasNorm = normalizeText(record.alias);
    if (!aliasNorm) {
      continue;
    }
    let confidence = 0;
    if (normalized === aliasNorm) {
      confidence = 1;
    } else if (normalized.includes(aliasNorm) || aliasNorm.includes(normalized)) {
      confidence = 0.92;
    } else {
      const aliasTokens = tokenSet(aliasNorm);
      confidence = jaccard(textTokens, aliasTokens);
      if (confidence < 0.5) {
        continue;
      }
      confidence = Math.min(0.89, confidence);
    }
    const candidate = {
      entity: record.entity,
      entityId: record.entityId,
      alias: record.alias,
      language: record.language,
      confidence
    };
    if (!best || confidence > best.confidence) {
      best = candidate;
      continue;
    }
    if (confidence < best.confidence) {
      continue;
    }
    const entityScore = ENTITY_PRIORITY[record.entity] - ENTITY_PRIORITY[best.entity];
    if (entityScore > 0 || entityScore === 0 && record.alias.length > best.alias.length) {
      best = candidate;
    }
  }
  return best;
}
function flattenSnapshotAliases(records, categorySlug) {
  return records.map((row) => ({
    entity: row.entity,
    entityId: `${categorySlug}:${row.entity_slug}`,
    entitySlug: row.entity_slug,
    alias: row.alias,
    language: row.language
  }));
}

// packages/geo/dist/schemas.js
var geoLevelSchema = external_exports.enum(["country", "state", "area", "neighbourhood"]);
var geoStatusSchema = external_exports.enum(["draft", "active", "paused", "archived"]);
var locationRuleSchema = external_exports.enum(["specific", "state", "none"]);
var locationRoleSchema = external_exports.enum(["at_buyer", "at_venue", "at_vendor"]);
var geoNodeSchema = external_exports.object({
  id: external_exports.string().min(1),
  parentId: external_exports.string().min(1).nullable(),
  level: geoLevelSchema,
  slug: external_exports.string().min(1).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be kebab-case"),
  name: external_exports.string().min(1),
  aliases: external_exports.array(external_exports.string().min(1)).default([]),
  lat: external_exports.number().finite().nullable().optional(),
  lng: external_exports.number().finite().nullable().optional(),
  isStatewide: external_exports.boolean().default(false),
  status: geoStatusSchema.default("active"),
  sort: external_exports.number().int().nonnegative().default(0)
}).strict();
var geoSeedSchema = external_exports.object({
  version: external_exports.number().int().positive().default(1),
  nodes: external_exports.array(geoNodeSchema).min(1)
}).strict().superRefine((seed, ctx) => {
  const byId = new Map(seed.nodes.map((node) => [node.id, node]));
  const slugs = /* @__PURE__ */ new Set();
  for (const node of seed.nodes) {
    if (slugs.has(node.slug)) {
      ctx.addIssue({
        code: external_exports.ZodIssueCode.custom,
        message: `Duplicate geo slug "${node.slug}".`,
        path: ["nodes"]
      });
    }
    slugs.add(node.slug);
    if (node.parentId && !byId.has(node.parentId)) {
      ctx.addIssue({
        code: external_exports.ZodIssueCode.custom,
        message: `Node "${node.slug}" references missing parent.`,
        path: ["nodes"]
      });
    }
    if (node.isStatewide && node.level !== "area" && node.level !== "neighbourhood") {
      ctx.addIssue({
        code: external_exports.ZodIssueCode.custom,
        message: `Statewide node "${node.slug}" must be area or neighbourhood level.`,
        path: ["nodes"]
      });
    }
  }
});
var coveragePlanCapsSchema = external_exports.object({
  maxCoverageLocations: external_exports.number().int().positive(),
  allowStatewide: external_exports.boolean(),
  maxStates: external_exports.number().int().positive()
}).strict();

// packages/geo/dist/covers-location.js
function buildGeoLookup(nodes) {
  const byId = /* @__PURE__ */ new Map();
  const bySlug = /* @__PURE__ */ new Map();
  for (const node of nodes) {
    byId.set(node.id, node);
    bySlug.set(node.slug, node);
  }
  return { byId, bySlug };
}
function statewideNodeForState(state, lookup) {
  for (const node of lookup.byId.values()) {
    if (node.parentId === state.id && node.isStatewide) {
      return node;
    }
  }
  return void 0;
}

// packages/geo/dist/tree.js
function listStates(nodes) {
  return nodes.filter((node) => node.level === "state" && node.status === "active").slice().sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}
function isDescendantOf(node, ancestorId, byId) {
  let current = node;
  while (current?.parentId) {
    if (current.parentId === ancestorId) {
      return true;
    }
    current = byId.get(current.parentId);
  }
  return false;
}
function listLocationsForState(stateSlug, nodes, options) {
  const includeStatewide = options?.includeStatewide ?? true;
  const state = nodes.find((node) => node.slug === stateSlug && node.level === "state" && node.status === "active");
  if (!state) {
    return [];
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = nodes.filter((node) => {
    if (node.status !== "active") {
      return false;
    }
    if (node.level !== "area" && node.level !== "neighbourhood") {
      return false;
    }
    if (!includeStatewide && node.isStatewide) {
      return false;
    }
    return isDescendantOf(node, state.id, byId);
  }).slice().sort((a, b) => {
    if (a.isStatewide !== b.isStatewide) {
      return a.isStatewide ? -1 : 1;
    }
    return a.sort - b.sort || a.name.localeCompare(b.name);
  });
  return children;
}
function ensureStatewideNodes(nodes) {
  const lookup = buildGeoLookup(nodes);
  const next = [...nodes];
  for (const state of listStates(nodes)) {
    const existing = statewideNodeForState(state, lookup);
    if (existing) {
      continue;
    }
    next.push({
      id: `${state.id}-statewide`,
      parentId: state.id,
      level: "area",
      slug: `${state.slug}-all`,
      name: `All of ${state.name}`,
      aliases: [`all ${state.name}`.toLowerCase()],
      lat: null,
      lng: null,
      isStatewide: true,
      status: "active",
      sort: 0
    });
  }
  return next;
}

// packages/geo/dist/match-alias.js
function normalize(input) {
  return input.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
function matchGeoAlias(text3, nodes, options) {
  const query = normalize(text3);
  if (!query) {
    return [];
  }
  const levels = options?.levels;
  const limit = options?.limit ?? 8;
  const hits = [];
  for (const node of nodes) {
    if (node.status !== "active") {
      continue;
    }
    if (levels && !levels.includes(node.level)) {
      continue;
    }
    const candidates = [node.name, node.slug.replace(/-/g, " "), ...node.aliases];
    for (const candidate of candidates) {
      const aliasNorm = normalize(candidate);
      if (!aliasNorm) {
        continue;
      }
      let confidence = 0;
      if (aliasNorm === query) {
        confidence = 1;
      } else if (aliasNorm.startsWith(query) || query.startsWith(aliasNorm)) {
        confidence = 0.92;
      } else if (aliasNorm.includes(query) || query.includes(aliasNorm)) {
        confidence = 0.8;
      } else {
        continue;
      }
      hits.push({ node, alias: candidate, confidence });
      break;
    }
  }
  return hits.sort((a, b) => b.confidence - a.confidence || a.node.name.localeCompare(b.node.name)).slice(0, limit);
}

// packages/geo/dist/active-geo.js
var active2 = null;
var listeners3 = /* @__PURE__ */ new Set();
function setActiveGeo(next) {
  if (active2?.version === next?.version && active2?.nodes === next?.nodes)
    return;
  active2 = next;
  for (const listener of listeners3)
    listener();
}
function getActiveGeo() {
  return active2;
}
function getActiveGeoVersion() {
  return active2?.version ?? 0;
}
function isLocationActiveForCategory(categorySlug, locationSlug) {
  const slugs = active2?.categoryActivation[categorySlug];
  if (!slugs || slugs.length === 0)
    return true;
  return slugs.includes(locationSlug);
}
var redirectSchema = external_exports.object({
  fromSlug: external_exports.string().min(1),
  toSlug: external_exports.string().min(1),
  fromId: external_exports.string().min(1),
  toId: external_exports.string().min(1)
}).strict();
var publishedGeoSchema = external_exports.object({
  version: external_exports.number().int().positive(),
  published_at: external_exports.string().nullable().optional(),
  nodes: external_exports.array(external_exports.unknown()),
  redirects: external_exports.array(redirectSchema).default([]),
  category_activation: external_exports.record(external_exports.array(external_exports.string())).default({})
});
function parsePublishedGeo(payload) {
  const parsed = publishedGeoSchema.safeParse(payload);
  if (!parsed.success)
    return null;
  const seed = geoSeedSchema.safeParse({ version: parsed.data.version, nodes: parsed.data.nodes });
  if (!seed.success)
    return null;
  return {
    version: parsed.data.version,
    publishedAt: parsed.data.published_at ?? null,
    nodes: ensureStatewideNodes(seed.data.nodes),
    redirects: parsed.data.redirects,
    categoryActivation: parsed.data.category_activation
  };
}

// packages/geo/dist/seeds/nigeria.json
var nigeria_default = {
  version: 1,
  nodes: [
    {
      id: "geo-ng",
      parentId: null,
      level: "country",
      slug: "nigeria",
      name: "Nigeria",
      aliases: ["NG", "Naija"],
      lat: 9.082,
      lng: 8.6753,
      isStatewide: false,
      status: "active",
      sort: 1
    },
    {
      id: "geo-lagos",
      parentId: "geo-ng",
      level: "state",
      slug: "lagos",
      name: "Lagos",
      aliases: ["Lagos State"],
      lat: 6.5244,
      lng: 3.3792,
      isStatewide: false,
      status: "active",
      sort: 1
    },
    {
      id: "geo-lagos-all",
      parentId: "geo-lagos",
      level: "area",
      slug: "lagos-all",
      name: "All of Lagos",
      aliases: ["all lagos", "entire lagos"],
      lat: 6.5244,
      lng: 3.3792,
      isStatewide: true,
      status: "active",
      sort: 0
    },
    {
      id: "geo-eti-osa",
      parentId: "geo-lagos",
      level: "area",
      slug: "eti-osa",
      name: "Eti-Osa",
      aliases: ["Eti Osa"],
      lat: 6.4589,
      lng: 3.6015,
      isStatewide: false,
      status: "active",
      sort: 1
    },
    {
      id: "geo-lekki",
      parentId: "geo-lagos",
      level: "area",
      slug: "lekki",
      name: "Lekki",
      aliases: ["Lekky"],
      lat: 6.4698,
      lng: 3.5852,
      isStatewide: false,
      status: "active",
      sort: 2
    },
    {
      id: "geo-lekki-phase-1",
      parentId: "geo-lekki",
      level: "neighbourhood",
      slug: "lekki-phase-1",
      name: "Lekki Phase 1",
      aliases: ["Lekki Ph1", "Lekki Phase1", "LP1"],
      lat: 6.4474,
      lng: 3.4722,
      isStatewide: false,
      status: "active",
      sort: 1
    },
    {
      id: "geo-victoria-island",
      parentId: "geo-lagos",
      level: "area",
      slug: "victoria-island",
      name: "Victoria Island",
      aliases: ["VI", "V.I."],
      lat: 6.4281,
      lng: 3.4219,
      isStatewide: false,
      status: "active",
      sort: 3
    },
    {
      id: "geo-ikoyi",
      parentId: "geo-lagos",
      level: "area",
      slug: "ikoyi",
      name: "Ikoyi",
      aliases: [],
      lat: 6.4541,
      lng: 3.4345,
      isStatewide: false,
      status: "active",
      sort: 4
    },
    {
      id: "geo-oniru",
      parentId: "geo-lagos",
      level: "area",
      slug: "oniru",
      name: "Oniru",
      aliases: ["Oniru Estate"],
      lat: 6.4312,
      lng: 3.45,
      isStatewide: false,
      status: "active",
      sort: 5
    },
    {
      id: "geo-ajah",
      parentId: "geo-lagos",
      level: "area",
      slug: "ajah",
      name: "Ajah",
      aliases: [],
      lat: 6.4667,
      lng: 3.5667,
      isStatewide: false,
      status: "active",
      sort: 6
    },
    {
      id: "geo-ikeja",
      parentId: "geo-lagos",
      level: "area",
      slug: "ikeja",
      name: "Ikeja",
      aliases: [],
      lat: 6.6018,
      lng: 3.3515,
      isStatewide: false,
      status: "active",
      sort: 7
    },
    {
      id: "geo-yaba",
      parentId: "geo-lagos",
      level: "area",
      slug: "yaba",
      name: "Yaba",
      aliases: [],
      lat: 6.5095,
      lng: 3.3711,
      isStatewide: false,
      status: "active",
      sort: 8
    },
    {
      id: "geo-surulere",
      parentId: "geo-lagos",
      level: "area",
      slug: "surulere",
      name: "Surulere",
      aliases: [],
      lat: 6.4969,
      lng: 3.3567,
      isStatewide: false,
      status: "active",
      sort: 9
    },
    {
      id: "geo-maryland",
      parentId: "geo-lagos",
      level: "area",
      slug: "maryland",
      name: "Maryland",
      aliases: [],
      lat: 6.571,
      lng: 3.367,
      isStatewide: false,
      status: "active",
      sort: 10
    },
    {
      id: "geo-magodo",
      parentId: "geo-lagos",
      level: "area",
      slug: "magodo",
      name: "Magodo",
      aliases: [],
      lat: 6.632,
      lng: 3.38,
      isStatewide: false,
      status: "active",
      sort: 11
    },
    {
      id: "geo-gbagada",
      parentId: "geo-lagos",
      level: "area",
      slug: "gbagada",
      name: "Gbagada",
      aliases: [],
      lat: 6.551,
      lng: 3.39,
      isStatewide: false,
      status: "active",
      sort: 12
    },
    {
      id: "geo-fct",
      parentId: "geo-ng",
      level: "state",
      slug: "fct",
      name: "FCT",
      aliases: ["Abuja", "Federal Capital Territory"],
      lat: 9.0765,
      lng: 7.3986,
      isStatewide: false,
      status: "active",
      sort: 2
    },
    {
      id: "geo-fct-all",
      parentId: "geo-fct",
      level: "area",
      slug: "fct-all",
      name: "All of FCT",
      aliases: ["all abuja", "all fct"],
      lat: 9.0765,
      lng: 7.3986,
      isStatewide: true,
      status: "active",
      sort: 0
    },
    {
      id: "geo-maitama",
      parentId: "geo-fct",
      level: "area",
      slug: "maitama",
      name: "Maitama",
      aliases: [],
      lat: 9.085,
      lng: 7.49,
      isStatewide: false,
      status: "active",
      sort: 1
    },
    {
      id: "geo-wuse",
      parentId: "geo-fct",
      level: "area",
      slug: "wuse",
      name: "Wuse",
      aliases: ["Wuse 2", "Wuse II"],
      lat: 9.064,
      lng: 7.48,
      isStatewide: false,
      status: "active",
      sort: 2
    },
    {
      id: "geo-garki",
      parentId: "geo-fct",
      level: "area",
      slug: "garki",
      name: "Garki",
      aliases: [],
      lat: 9.03,
      lng: 7.48,
      isStatewide: false,
      status: "active",
      sort: 3
    },
    {
      id: "geo-asokoro",
      parentId: "geo-fct",
      level: "area",
      slug: "asokoro",
      name: "Asokoro",
      aliases: [],
      lat: 9.04,
      lng: 7.52,
      isStatewide: false,
      status: "active",
      sort: 4
    },
    {
      id: "geo-gwarinpa",
      parentId: "geo-fct",
      level: "area",
      slug: "gwarinpa",
      name: "Gwarinpa",
      aliases: [],
      lat: 9.11,
      lng: 7.4,
      isStatewide: false,
      status: "active",
      sort: 5
    }
  ]
};

// packages/geo/dist/seeds/index.js
function loadNigeriaGeoSeed() {
  const parsed = geoSeedSchema.parse(nigeria_default);
  return {
    ...parsed,
    nodes: ensureStatewideNodes(parsed.nodes)
  };
}
function listBuiltInGeoNodes() {
  return loadNigeriaGeoSeed().nodes;
}
function listGeoSeedNodes() {
  return getActiveGeo()?.nodes ?? listBuiltInGeoNodes();
}

// packages/catalog/dist/sync.js
var CATALOG_CACHE_KEY = "askalert.catalog.published.v1";
var GEO_CACHE_KEY = "askalert.geo.published.v1";
var catalogSource = "seed";
var geoSource = "seed";
function getCatalogSyncStatus() {
  return {
    catalogVersion: getActiveCatalogVersion(),
    geoVersion: getActiveGeoVersion(),
    catalogSource,
    geoSource
  };
}
function readCache(storage, key) {
  if (!storage)
    return null;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function writeCache(storage, key, payload) {
  if (!storage)
    return;
  try {
    storage.setItem(key, JSON.stringify(payload));
  } catch {
  }
}
function applyCachedCatalog(storage) {
  let applied = false;
  if (getActiveCatalogVersion() === 0) {
    const parsed = parsePublishedCatalog(readCache(storage, CATALOG_CACHE_KEY));
    if (parsed) {
      setActiveCatalog({ version: parsed.version, seeds: parsed.seeds });
      catalogSource = "cache";
      applied = true;
    }
  }
  if (getActiveGeoVersion() === 0) {
    const parsed = parsePublishedGeo(readCache(storage, GEO_CACHE_KEY));
    if (parsed) {
      setActiveGeo(toActiveGeo(parsed));
      geoSource = "cache";
      applied = true;
    }
  }
  return applied;
}
function toActiveGeo(parsed) {
  return {
    version: parsed.version,
    nodes: parsed.nodes,
    redirects: parsed.redirects,
    categoryActivation: parsed.categoryActivation
  };
}
async function syncCatalogDomain(client, storage) {
  const versionResult = await client.rpc("catalog_published_version");
  if (versionResult.error || typeof versionResult.data !== "number") {
    return { changed: false, offline: true };
  }
  const latest = versionResult.data;
  if (latest <= 0 || latest === getActiveCatalogVersion()) {
    return { changed: false, offline: false };
  }
  const snapshot = await client.rpc("catalog_get_published");
  if (snapshot.error)
    return { changed: false, offline: true };
  const parsed = parsePublishedCatalog(snapshot.data);
  if (!parsed)
    return { changed: false, offline: false };
  setActiveCatalog({ version: parsed.version, seeds: parsed.seeds });
  catalogSource = "remote";
  writeCache(storage, CATALOG_CACHE_KEY, snapshot.data);
  return { changed: true, offline: false };
}
async function syncGeoDomain(client, storage) {
  const versionResult = await client.rpc("geo_published_version");
  if (versionResult.error || typeof versionResult.data !== "number") {
    return { changed: false, offline: true };
  }
  const latest = versionResult.data;
  if (latest <= 0 || latest === getActiveGeoVersion()) {
    return { changed: false, offline: false };
  }
  const snapshot = await client.rpc("geo_get_published");
  if (snapshot.error)
    return { changed: false, offline: true };
  const parsed = parsePublishedGeo(snapshot.data);
  if (!parsed)
    return { changed: false, offline: false };
  setActiveGeo(toActiveGeo(parsed));
  geoSource = "remote";
  writeCache(storage, GEO_CACHE_KEY, snapshot.data);
  return { changed: true, offline: false };
}
async function syncPublishedCatalog(client, options = {}) {
  const storage = options.storage ?? null;
  applyCachedCatalog(storage);
  let catalog = { changed: false, offline: true };
  let geo = { changed: false, offline: true };
  try {
    [catalog, geo] = await Promise.all([
      syncCatalogDomain(client, storage),
      syncGeoDomain(client, storage)
    ]);
  } catch {
  }
  if (options.surface) {
    try {
      await client.rpc("report_catalog_surface", {
        p_surface: options.surface,
        p_catalog_version: getActiveCatalogVersion(),
        p_geo_version: getActiveGeoVersion()
      });
    } catch {
    }
  }
  return {
    ...getCatalogSyncStatus(),
    changed: catalog.changed || geo.changed,
    offline: catalog.offline || geo.offline
  };
}

// packages/catalog/dist/admin-remote.js
var versionRowSchema = external_exports.object({
  version: external_exports.number().int(),
  published_at: external_exports.string().nullable(),
  published_by: external_exports.string().nullable(),
  change_note: external_exports.string().default("")
});
var catalogStateSchema = external_exports.object({
  published_version: external_exports.number().int(),
  drafts: external_exports.array(external_exports.unknown()),
  versions: external_exports.array(versionRowSchema.extend({ category_count: external_exports.number().int().default(0) })),
  gaps: external_exports.array(external_exports.object({
    id: external_exports.string(),
    term: external_exports.string(),
    hit_count: external_exports.number().int(),
    last_seen_at: external_exports.string(),
    suggestions: external_exports.unknown().optional()
  }))
});
var publishResultSchema = external_exports.object({ version: external_exports.number().int() }).passthrough();
var geoDraftSchema = external_exports.object({
  nodes: external_exports.array(geoNodeSchema),
  redirects: external_exports.array(external_exports.object({
    fromSlug: external_exports.string(),
    toSlug: external_exports.string(),
    fromId: external_exports.string(),
    toId: external_exports.string()
  })).default([]),
  category_activation: external_exports.record(external_exports.array(external_exports.string())).default({})
});
var geoStateSchema = external_exports.object({
  published_version: external_exports.number().int(),
  draft: external_exports.unknown().nullable(),
  versions: external_exports.array(versionRowSchema.extend({ node_count: external_exports.number().int().default(0) }))
});
var healthSchema = external_exports.object({
  catalog_version: external_exports.number().int(),
  geo_version: external_exports.number().int(),
  readiness_gate: external_exports.number().int(),
  gap_count: external_exports.number().int(),
  surfaces: external_exports.array(external_exports.object({
    surface: external_exports.string(),
    catalog_version: external_exports.number().int(),
    geo_version: external_exports.number().int(),
    reported_at: external_exports.string(),
    catalog_match: external_exports.boolean(),
    geo_match: external_exports.boolean()
  })),
  live_categories: external_exports.array(external_exports.object({
    slug: external_exports.string(),
    name: external_exports.string(),
    approved_vendors: external_exports.number().int(),
    ready: external_exports.boolean()
  }))
});

// packages/catalog/dist/restructure.js
var CATALOG_SERVICE_REMAP = [
  {
    fromCategorySlug: "car-hire",
    fromServiceSlug: "hourly-with-driver",
    toCategorySlug: "auto-services",
    toServiceSlug: "car-rental-with-driver"
  },
  {
    fromCategorySlug: "car-hire",
    fromServiceSlug: "daily-with-driver",
    toCategorySlug: "auto-services",
    toServiceSlug: "car-rental-with-driver"
  },
  {
    fromCategorySlug: "car-hire",
    fromServiceSlug: "airport-transfer",
    toCategorySlug: "auto-services",
    toServiceSlug: "airport-transfer"
  },
  {
    fromCategorySlug: "car-hire",
    fromServiceSlug: "wedding-car",
    toCategorySlug: "auto-services",
    toServiceSlug: "car-rental-with-driver"
  },
  {
    fromCategorySlug: "car-hire-with-driver",
    fromServiceSlug: "hourly-with-driver",
    toCategorySlug: "auto-services",
    toServiceSlug: "car-rental-with-driver"
  },
  {
    fromCategorySlug: "car-hire-with-driver",
    fromServiceSlug: "daily-with-driver",
    toCategorySlug: "auto-services",
    toServiceSlug: "car-rental-with-driver"
  },
  {
    fromCategorySlug: "car-hire-with-driver",
    fromServiceSlug: "airport-transfer",
    toCategorySlug: "auto-services",
    toServiceSlug: "airport-transfer"
  },
  {
    fromCategorySlug: "car-hire-with-driver",
    fromServiceSlug: "wedding-car",
    toCategorySlug: "auto-services",
    toServiceSlug: "car-rental-with-driver"
  },
  {
    fromCategorySlug: "auto-services",
    fromServiceSlug: "mechanic",
    toCategorySlug: "auto-services",
    toServiceSlug: "engine-and-mechanical-repair"
  },
  {
    fromCategorySlug: "auto-services",
    fromServiceSlug: "car-wash",
    toCategorySlug: "auto-services",
    toServiceSlug: "car-wash-and-detailing"
  }
];
var TYPE_REMAP = {
  car: "sedan"
};
function remapKey(categorySlug, serviceSlug) {
  return `${categorySlug}:${serviceSlug}`;
}
var REMAP_BY_KEY = new Map(CATALOG_SERVICE_REMAP.map((row) => [remapKey(row.fromCategorySlug, row.fromServiceSlug), row]));
function mapTypeSlug(slug) {
  return TYPE_REMAP[slug] ?? slug;
}
function redirectArchivedCatalogMatch(input, seeds) {
  const categorySlug = input.categorySlug;
  if (!categorySlug) {
    return {
      categorySlug: null,
      typeSlug: input.typeSlug,
      serviceSlugs: [...input.serviceSlugs]
    };
  }
  const seed = seeds.find((item) => item.category_slug === categorySlug);
  const targetSlug = seed?.status === "archived" && seed.redirect_slug ? seed.redirect_slug : categorySlug;
  const serviceSlugs = [
    ...new Set(input.serviceSlugs.map((serviceSlug) => {
      const rule = REMAP_BY_KEY.get(remapKey(categorySlug, serviceSlug));
      return rule?.toServiceSlug ?? serviceSlug;
    }))
  ];
  const typeSlug = input.typeSlug ? mapTypeSlug(input.typeSlug) : null;
  return { categorySlug: targetSlug, typeSlug, serviceSlugs };
}

// packages/conversation/dist/money-read.js
var MAX_NAIRA2 = 21e6;
var MONTH2 = "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)";
var NOT_MONEY2 = [
  /(?:https?:\/\/|www\.)\S+|\S+@\S+/g,
  /(?<![\d,.])(?:\+\d[\d\s-]{8,}\d|234[\s-]?[789][01]\d[\d\s-]{6,}\d|0[789][01]\d[\s-]?\d{3}[\s-]?\d{4})(?!\d|,\d)/g,
  /(?<![\d,])(?:19|20)\d\d[-/](?:1[0-2]|0?[1-9])(?:[-/]\d{1,2})?(?!\d)/g,
  /(?<![\d,])\d{1,2}[/.-]\d{1,2}[/.-](?:19|20)?\d\d(?!\d)/g,
  new RegExp(`(?<![\\d,.])\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH2}(?![a-z])(?:,?\\s*(?:19|20)\\d\\d)?`, "g"),
  new RegExp(`(?<![a-z])${MONTH2}\\s+(?:(?:19|20)\\d\\d|\\d{1,2}(?:st|nd|rd|th)?)(?!\\d|,\\d|[a-z])`, "g"),
  /(?<![\d,])\d{1,2}(?::\d\d)(?!\d)|(?<![\d,.])\d{1,2}\s?[ap]\.?m(?![a-z])\.?/g,
  /(?<![\d,.])\d+(?:st|nd|rd|th)(?![a-z])/g,
  /(?:#|(?<![a-z])(?:ref|reference|invoice|order|booking|receipt|id|code|account|acct)(?![a-z])\.?(?:\s*(?:no\.?|number|#|is))?\s*[:#-]?)\s*[a-z]{0,5}-?\d[\d-]*(?!\d|,\d|[a-z])/g,
  /(?<![a-z0-9])(?!ngn\d|n\d)[a-z]{1,8}[-_]?\d{2,}[a-z0-9-]*/g,
  /(?<![\d,.])\d[\d,]*(?:\.\d+)?\s*(?:litres?|liters?|kg|km|metres?|meters?|sqm|pieces?|pcs|units?|guests?|pax|people|heads?|persons?|rooms?|days?|hours?|hrs?|weeks?|months?|years?|percent|plates?|cartons?|bags?|kva)(?![a-z])|\d+(?:\.\d+)?\s*%/g
];
var UNITS2 = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90
};
var UNIT_WORD2 = Object.keys(UNITS2).sort((a, b) => b.length - a.length).join("|");
var WORD2 = `(?:${UNIT_WORD2}|hundred|thousand|million|grand|half|a|k)`;
var WORD_RUN2 = new RegExp(`(?<![a-z0-9])(?<!\\d\\s)(?:${UNIT_WORD2}|a|half)(?![a-z])(?:(?:\\s+|-)(?:and\\s+)?${WORD2}(?![a-z]))*(\\s*naira(?![a-z]))?`, "g");
var FIGURE2 = /(?:(₦|ngn|(?<![a-z])n(?=\d))\s*)?(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?!\d)(?:(\s*)(k|m|thousand|million|grand)(?![a-z0-9-]))?(\s*naira(?![a-z]))?/g;
function wordValue2(run) {
  let total = 0;
  let current = 0;
  const tokens = run.split(/[\s-]+/).filter((t) => t && t !== "and" && t !== "naira");
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    const next = tokens[i + 1];
    if (t in UNITS2)
      current += UNITS2[t];
    else if (t === "half")
      current += 0.5;
    else if (t === "a") {
      if (next !== "half" && current === 0 && tokens[i - 1] !== "half")
        current = 1;
    } else if (t === "hundred")
      current = (current || 1) * 100;
    else if (t === "million") {
      total += (current || 1) * 1e6;
      current = 0;
    } else {
      total += (current || 1) * 1e3;
      current = 0;
    }
  }
  return total + current;
}
var blank2 = (text3, re) => text3.replace(re, (m) => "#".repeat(m.length));
function findAmounts2(input) {
  let text3 = (input ?? "").toLowerCase();
  for (const re of NOT_MONEY2)
    text3 = blank2(text3, re);
  const found = [];
  const add = (naira, start, raw) => {
    if (naira > 0 && naira <= MAX_NAIRA2)
      found.push({ naira, start, end: start + raw.length });
  };
  text3 = text3.replace(WORD_RUN2, (run, naira, offset) => {
    const scaled = /(?<![a-z])(?:thousand|million|grand|k)(?![a-z])/.test(run);
    if (!scaled && !naira)
      return run;
    const value = wordValue2(run);
    if (value < 1e3 && !naira)
      return run;
    add(value, offset, run.replace(/\s+$/, ""));
    return "#".repeat(run.length);
  });
  for (const m of text3.matchAll(FIGURE2)) {
    const [raw, sign, whole, fraction, gap, scale, naira] = m;
    const base = Number(`${whole.replace(/,/g, "")}${fraction ?? ""}`);
    let factor = 1;
    if (scale === "m" || scale === "million")
      factor = 1e6;
    else if (scale)
      factor = 1e3;
    if (scale === "m" && gap && !sign && !naira)
      continue;
    const marked = Boolean(sign || scale || naira || whole.includes(","));
    if (!marked && (base < 1e3 || base >= 1990 && base <= 2099))
      continue;
    add(Math.round(base * factor * 100) / 100, m.index, raw.replace(/\s+$/, ""));
  }
  return found.sort((a, b) => a.start - b.start);
}
function readMoney2(input) {
  const amounts = [...new Set(findAmounts2(input).map((s) => Math.round(s.naira * 100)))];
  if (amounts.length === 1)
    return { status: "one", amountMinor: amounts[0], amounts };
  return amounts.length === 0 ? { status: "none", amountMinor: null, amounts } : { status: "ambiguous", amountMinor: null, amounts };
}

// packages/conversation/dist/free-text.js
var MONTHS = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12
};
function parseLooseDate(text3, now = /* @__PURE__ */ new Date()) {
  const iso = text3.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const dayMonth = text3.match(/\b(\d{1,2})\s+([A-Za-z]+)\b/);
  if (dayMonth) {
    const month = MONTHS[dayMonth[2].toLowerCase()];
    if (month) {
      const year = now.getFullYear();
      const day = Number(dayMonth[1]);
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  return null;
}
function parseGuests(text3) {
  const match = text3.match(/\b(\d{2,4})\s*(guests?|pax|people|persons?)\b/i) ?? text3.match(/\bfor\s+(\d{2,4})\b/i);
  if (!match) {
    return null;
  }
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}
function parseBudgetNaira(text3) {
  const said = /\b(?:budget|max|under)\b/i.exec(text3);
  if (said)
    return readMoney2(text3.slice(said.index)).amountMinor;
  return /\d\s*k\b/i.test(text3) ? readMoney2(text3).amountMinor : null;
}
function parseFreeTextRequest(text3, options) {
  const seeds = (options?.seeds ?? listCatalogSeeds().filter((seed) => categoryAvailability(seed.status) === "full" || seed.status === "archived" && Boolean(seed.redirect_slug))).map((seed) => ({ ...seed, services: seed.services.filter((s) => isServiceOffered(seed.redirect_slug ?? seed.category_slug, s.slug)) }));
  const nodes = listGeoSeedNodes();
  const notes = [];
  const gaps = [];
  const draftPatch = {};
  let categorySlug = null;
  let typeSlug = null;
  const serviceSlugs = /* @__PURE__ */ new Set();
  for (const seed of seeds) {
    const snapshot = buildSnapshotFromSeed(seed);
    const aliases = flattenSnapshotAliases(snapshot.aliases, seed.category_slug);
    const hit = matchAlias(text3, aliases);
    if (!hit) {
      continue;
    }
    const entitySlug = hit.entityId.includes(":") ? hit.entityId.slice(hit.entityId.indexOf(":") + 1) : hit.entityId;
    if (hit.entity === "category") {
      categorySlug = seed.category_slug;
      notes.push(`Matched category via \u201C${hit.alias}\u201D.`);
    } else if (hit.entity === "type") {
      categorySlug = seed.category_slug;
      typeSlug = entitySlug;
      notes.push(`Matched type via \u201C${hit.alias}\u201D.`);
    } else if (hit.entity === "service") {
      categorySlug = seed.category_slug;
      serviceSlugs.add(entitySlug);
      notes.push(`Matched service via \u201C${hit.alias}\u201D.`);
    }
  }
  const lower = text3.toLowerCase();
  for (const seed of seeds) {
    if (!categorySlug && lower.includes(seed.category_name.toLowerCase())) {
      categorySlug = seed.category_slug;
    }
    for (const type of seed.types) {
      if (!typeSlug && lower.includes(type.name.toLowerCase())) {
        categorySlug = seed.category_slug;
        typeSlug = type.slug;
      }
    }
    for (const service of seed.services) {
      if (lower.includes(service.name.toLowerCase())) {
        categorySlug = seed.category_slug;
        serviceSlugs.add(service.slug);
      }
    }
  }
  if (/wedding|owambe|burial|funeral|birthday|naming|party/.test(lower)) {
    categorySlug = categorySlug ?? "events";
    if (!typeSlug) {
      if (/wedding|owambe/.test(lower)) {
        typeSlug = "wedding";
      } else if (/burial|funeral/.test(lower)) {
        typeSlug = "burial-funeral";
      } else if (/birthday/.test(lower)) {
        typeSlug = "birthday";
      } else if (/naming/.test(lower)) {
        typeSlug = "naming-ceremony";
      }
    }
  }
  const place = "\\b(apartment|flat|house|duplex|property|office|shop|land)\\b";
  const intent = "(\\bview(ing)?\\b|to rent|to buy|for rent|for sale)";
  const viewing = new RegExp(`house\\s*hunt|property viewing|${intent}.{0,40}${place}|${place}.{0,40}${intent}`).test(lower);
  if (/home\s*care|cleaner|cleaning/.test(lower)) {
    categorySlug = "home-care";
  } else if (viewing && seeds.some((seed) => seed.category_slug === "real-estate")) {
    categorySlug = "real-estate";
    serviceSlugs.add("property-viewing");
  } else if (/shortlet|apartment|airbnb/.test(lower)) {
    categorySlug = categorySlug === "events" ? categorySlug : "shortlets";
  }
  const geoHits = matchGeoAlias(text3, [...nodes], { limit: 8 }).filter((hit) => hit.node.level !== "country" && hit.node.status === "active");
  const rankedGeo = [...geoHits].sort((a, b) => {
    const rank = (level) => level === "neighbourhood" ? 3 : level === "area" ? 2 : level === "state" ? 1 : 0;
    const lengthScore = (name) => name.length;
    return rank(b.node.level) - rank(a.node.level) || lengthScore(b.node.name) - lengthScore(a.node.name);
  });
  const phase1 = nodes.find((node) => node.slug === "lekki-phase-1" && /lekki\s*phase\s*1|lekky\s*phase\s*1/i.test(text3));
  const vi = nodes.find((node) => node.slug === "victoria-island" && /\b(vi|victoria\s*island)\b/i.test(text3));
  const bestGeo = phase1 ?? vi ?? rankedGeo[0]?.node;
  if (bestGeo) {
    draftPatch.locationSlug = bestGeo.slug;
    if (bestGeo.level === "state") {
      draftPatch.stateSlug = bestGeo.slug;
    } else {
      const parent = nodes.find((node) => node.id === bestGeo.parentId);
      if (parent?.level === "state") {
        draftPatch.stateSlug = parent.slug;
      } else if (parent?.parentId) {
        const grand = nodes.find((node) => node.id === parent.parentId);
        if (grand?.level === "state") {
          draftPatch.stateSlug = grand.slug;
        }
      }
    }
    notes.push(`Matched location \u201C${bestGeo.name}\u201D.`);
  }
  const guests = parseGuests(text3);
  const date = parseLooseDate(text3, options?.now);
  const budget = parseBudgetNaira(text3);
  const redirected = redirectArchivedCatalogMatch({
    categorySlug,
    typeSlug,
    serviceSlugs: [...serviceSlugs]
  }, seeds);
  categorySlug = redirected.categorySlug;
  typeSlug = redirected.typeSlug;
  let redirectedServices = redirected.serviceSlugs;
  if (categorySlug && !seeds.some((seed) => seed.category_slug === categorySlug)) {
    categorySlug = null;
    typeSlug = null;
    redirectedServices = [];
  }
  if (categorySlug && draftPatch.locationSlug && !isLocationActiveForCategory(categorySlug, draftPatch.locationSlug)) {
    delete draftPatch.locationSlug;
    delete draftPatch.stateSlug;
  }
  if (categorySlug) {
    draftPatch.categorySlug = categorySlug;
  }
  if (typeSlug) {
    draftPatch.typeSlug = typeSlug;
  }
  if (redirectedServices.length > 0) {
    draftPatch.items = redirectedServices.map((serviceSlug) => ({
      serviceSlug,
      quantity: guests
    }));
  } else if (guests != null && categorySlug === "events") {
    draftPatch.items = [{ serviceSlug: "catering", quantity: guests }];
    notes.push("Assumed catering from guest count.");
  }
  if (date) {
    draftPatch.startDate = date;
  }
  if (budget != null) {
    draftPatch.budgetMaxMinor = budget;
  }
  const unknownish = text3.match(/\b(?:need|want|find)\s+([a-zA-Z][a-zA-Z\s-]{2,40})\b/i);
  if (unknownish && serviceSlugs.size === 0 && !matchAlias(unknownish[1], [])) {
    const term = unknownish[1].trim();
    const anyHit = seeds.some((seed) => {
      const snapshot = buildSnapshotFromSeed(seed);
      return Boolean(matchAlias(term, flattenSnapshotAliases(snapshot.aliases, seed.category_slug)));
    });
    if (!anyHit && term.length > 2) {
      gaps.push({
        id: `gap_${Date.now()}`,
        term,
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      notes.push(`Logged catalog gap for \u201C${term}\u201D.`);
    }
  }
  const filled = [
    draftPatch.categorySlug,
    draftPatch.typeSlug,
    draftPatch.items?.length,
    draftPatch.locationSlug,
    draftPatch.startDate
  ].filter(Boolean).length;
  return {
    draftPatch,
    gaps,
    confidence: filled >= 4 ? "high" : filled >= 2 ? "medium" : "low",
    notes
  };
}
function constrainedOptionsForPrompt(categorySlug) {
  const seeds = listLiveCatalogSeeds();
  const seed = categorySlug ? findCatalogSeedBySlug(categorySlug) : null;
  const active3 = seed && categoryAvailability(seed.status) === "full" ? [seed] : seeds;
  return {
    categories: seeds.map((item) => item.category_slug),
    types: active3.flatMap((item) => item.types.map((type) => type.slug)),
    services: active3.flatMap((item) => item.services.map((service) => service.slug)),
    locations: listGeoSeedNodes().filter((node) => node.level !== "country").map((node) => node.slug)
  };
}

// packages/conversation/dist/whatsapp-limits.js
var WHATSAPP_CAPTURE_LIMITS = {
  replyButtonsMax: 3,
  listRowsMax: 10,
  /** Reserve one list row for “More”. */
  listRowsPerPage: 9,
  buttonTitleMaxChars: 20,
  listRowTitleMaxChars: 24,
  bodyMaxChars: 1024
};
function truncateLabel(text3, max) {
  const trimmed = text3.trim();
  if (trimmed.length <= max) {
    return trimmed;
  }
  return `${trimmed.slice(0, Math.max(1, max - 1))}\u2026`;
}

// packages/conversation/dist/whatsapp-builders.js
function buildTextMessage(body, channel = "whatsapp", limits = WHATSAPP_CAPTURE_LIMITS) {
  return {
    channel,
    kind: "text",
    body: body.slice(0, limits.bodyMaxChars)
  };
}
function buildReplyButtons(body, buttons, channel = "whatsapp", limits = WHATSAPP_CAPTURE_LIMITS) {
  const sliced = buttons.slice(0, limits.replyButtonsMax).map((button) => ({
    id: button.id,
    title: truncateLabel(button.title, limits.buttonTitleMaxChars)
  }));
  if (sliced.length === 0) {
    return buildTextMessage(body, channel, limits);
  }
  return {
    channel,
    kind: "buttons",
    body: body.slice(0, limits.bodyMaxChars),
    buttons: sliced
  };
}
function buildListMessage(body, rows, options) {
  const limits = options?.limits ?? WHATSAPP_CAPTURE_LIMITS;
  const page = Math.max(0, options?.page ?? 0);
  const channel = options?.channel ?? "whatsapp";
  const start = page * limits.listRowsPerPage;
  const pageRows = rows.slice(start, start + limits.listRowsPerPage).map((row) => ({
    id: row.id,
    title: truncateLabel(row.title, limits.listRowTitleMaxChars),
    description: row.description
  }));
  const hasMore = start + limits.listRowsPerPage < rows.length;
  if (hasMore) {
    pageRows.push({
      id: `more:${page + 1}`,
      title: "More",
      description: "See more options"
    });
  }
  if (pageRows.length === 0) {
    return buildTextMessage(body, channel, limits);
  }
  return {
    channel,
    kind: "list",
    body: body.slice(0, limits.bodyMaxChars),
    buttonLabel: truncateLabel(options?.buttonLabel ?? "Choose", limits.buttonTitleMaxChars),
    rows: pageRows,
    page,
    hasMore
  };
}

// packages/conversation/dist/off-topic.js
var ON_TOPIC = /\b(need|want|book|quote|price|cost|cater|wedding|event|plumb|clean|photogra|vendor|service|request|help|budget|guests?|lekki|lagos|hire|find)\b/i;
var OFF_TOPIC = /\b(crypto|bitcoin|lottery|dating|nude|porn|hack|password|politics|election|joke|meme|weather only)\b/i;
function isLikelyOffTopic(text3) {
  const trimmed = text3.trim();
  if (trimmed.length < 2) {
    return false;
  }
  if (OFF_TOPIC.test(trimmed) && !ON_TOPIC.test(trimmed)) {
    return true;
  }
  return false;
}
var OFF_TOPIC_REPLY = "I can help with requests, quotes, bookings, and support on AskAlert. Reply MENU to see options, or tell me what you need.";

// packages/conversation/dist/machine.js
function withVersionedIds(message, version) {
  if (message.kind === "buttons") {
    return {
      ...message,
      buttons: message.buttons.map((button) => ({
        ...button,
        id: encodeReplyId(version, button.id)
      }))
    };
  }
  if (message.kind === "list") {
    return {
      ...message,
      rows: message.rows.map((row) => ({
        ...row,
        id: encodeReplyId(version, row.id)
      }))
    };
  }
  return message;
}
function withOfferedMode(session) {
  const mode = session.draft.involvement;
  if (!mode || isOffered(session, mode))
    return session;
  return { ...session, draft: { ...session.draft, involvement: "match" } };
}
function isOffered(session, mode) {
  if (mode === "assist")
    return session.offeredModes?.assist === true;
  if (mode === "autopilot")
    return session.offeredModes?.autopilot === true;
  return true;
}
function modePrompt(session, page) {
  const choices = [
    { mode: "match", title: "Match" },
    { mode: "relay", title: "Relay" },
    { mode: "assist", title: "Assist" },
    { mode: "autopilot", title: "Autopilot" }
  ].filter((choice) => isOffered(session, choice.mode)).map((choice) => ({ id: `mode:${choice.mode}`, title: choice.title }));
  const question = "How involved should AskAlert be?";
  return choices.length <= 3 ? buildReplyButtons(question, choices) : buildListMessage(question, choices, { page, buttonLabel: "Modes" });
}
function bumpAndPrompt(unchecked, page = 0) {
  const session = withOfferedMode(unchecked);
  const version = session.history.length === 0 ? session.replyVersion || 1 : (session.replyVersion || 1) + 1;
  const base = promptForStep({ ...session, replyVersion: version }, page);
  const message = withVersionedIds(base, version);
  return {
    session: { ...session, replyVersion: version, updatedAt: (/* @__PURE__ */ new Date()).toISOString() },
    message
  };
}
function stamp(session, role, text3) {
  return {
    ...session,
    history: [
      ...session.history,
      { role, text: text3, at: (/* @__PURE__ */ new Date()).toISOString() }
    ].slice(-80),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function withDraft(session, patch) {
  return {
    ...session,
    draft: { ...session.draft, ...patch },
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function promptForStep(session, page = 0) {
  const seeds = listLiveCatalogSeeds();
  const nodes = listGeoSeedNodes();
  switch (session.step) {
    case "category":
      return buildListMessage("What do you need help with?", [
        ...travelLinks().length ? [{ id: `category:${TRAVEL_TOUR.slug}`, title: TRAVEL_TOUR.name }] : [],
        ...seeds.map((seed) => ({
          id: `category:${seed.category_slug}`,
          title: seed.category_name
        }))
      ], { page, buttonLabel: "Categories" });
    case "type": {
      const seed = findCatalogSeedBySlug(session.draft.categorySlug ?? "");
      return buildListMessage(`Which ${(seed?.type_label ?? "type").toLowerCase()} is this?`, (seed?.types ?? []).filter((type) => type.status === "active").filter((type) => !session.draft.linkedService || seed?.services.find((s) => s.slug === session.draft.linkedService)?.type_slugs.includes(type.slug)).map((type) => ({ id: `type:${type.slug}`, title: type.name })), { page, buttonLabel: "Types" });
    }
    case "services": {
      const seed = findCatalogSeedBySlug(session.draft.categorySlug ?? "");
      const typeSlug = session.draft.typeSlug;
      const services = (seed?.services ?? []).filter((service) => service.status === "active" && isServiceOffered(session.draft.categorySlug, service.slug) && (!typeSlug || service.type_slugs.includes(typeSlug)));
      const rows = services.map((service) => ({
        id: `service:${service.slug}`,
        title: service.name
      }));
      if (session.draft.items.length > 0) {
        rows.unshift({ id: "services:done", title: "Done" });
      }
      return buildListMessage(session.draft.items.length > 0 ? "Add another service, or tap Done." : "Which services do you need?", rows, { page, buttonLabel: "Services" });
    }
    case "details": {
      const item = session.draft.items.find((row) => row.quantity == null);
      const seed = findCatalogSeedBySlug(session.draft.categorySlug ?? "");
      const service = seed?.services.find((row) => row.slug === item?.serviceSlug);
      return buildTextMessage(quantityQuestion(session.draft.categorySlug, item?.serviceSlug, service?.name ?? "this service"));
    }
    case "date":
      return buildTextMessage("What date do you need this? (for example 20 December)");
    case "time":
      return buildTextMessage("What time should the driver be there? (for example 3:30pm)");
    case "pickup":
      return buildTextMessage("Where should the driver pick you up? (for example the airport and terminal, or your address)");
    case "flight":
      return buildReplyButtons("What is your flight number? Tap Skip if you have none.", [{ id: "flight:skip", title: "Skip" }]);
    case "location_state":
      return buildListMessage("Which state?", listStates(nodes).map((state) => ({
        id: `state:${state.slug}`,
        title: state.name
      })), { page, buttonLabel: "States" });
    case "location_place":
      return buildListMessage("Which location?", listLocationsForState(session.draft.stateSlug ?? "lagos", nodes, {
        includeStatewide: false
      }).filter((node) => isLocationActiveForCategory(session.draft.categorySlug ?? "", node.slug)).map((node) => ({
        id: `place:${node.slug}`,
        title: node.name
      })), { page, buttonLabel: "Locations" });
    case "budget":
      return buildReplyButtons("Do you have a maximum budget?", [
        { id: "budget:skip", title: "Skip" },
        { id: "budget:ask", title: "Enter amount" }
      ]);
    case "mode":
      return modePrompt(session, page);
    case "confirm":
      return buildReplyButtons(summarizeDraft(session.draft), [
        { id: "confirm:submit", title: "Submit" },
        { id: "confirm:edit", title: "Edit" },
        { id: "confirm:cancel", title: "Cancel" }
      ]);
    case "done":
      return buildTextMessage("Request captured. We are matching vendors now.");
    case "cancelled":
      return buildTextMessage("Cancelled. Send a new message anytime to start again.");
    default:
      return buildTextMessage("Tell me what you need.");
  }
}
function summarizeDraft(draft) {
  const seed = draft.categorySlug ? findCatalogSeedBySlug(draft.categorySlug) : null;
  const typeName = seed?.types.find((type) => type.slug === draft.typeSlug)?.name ?? draft.typeSlug;
  const services = draft.items.map((item) => {
    const name = seed?.services.find((service) => service.slug === item.serviceSlug)?.name ?? item.serviceSlug;
    return quantityPhrase(draft.categorySlug, item.serviceSlug, item.quantity, name);
  }).join(", ");
  return [
    "Please confirm your ask:",
    `\u2022 ${seed?.category_name ?? draft.categorySlug ?? "Category"} \xB7 ${typeName ?? "Type"}`,
    `\u2022 ${services || "No services"}`,
    `\u2022 ${draft.startDate ?? "Date TBD"}${draft.startTime ? ` ${draft.startTime}` : ""} \xB7 ${draft.locationSlug ?? "Location TBD"}`,
    ...draft.venueText ? [`\u2022 Pickup: ${draft.venueText}`] : [],
    ...draft.flightNumber ? [`\u2022 Flight: ${draft.flightNumber}`] : [],
    draft.budgetMaxMinor != null ? `\u2022 Budget up to \u20A6${Math.round(draft.budgetMaxMinor / 100).toLocaleString("en-NG")}` : "\u2022 Budget not set",
    `\u2022 Mode: ${draft.involvement ?? "match"}`
  ].join("\n");
}
function nextAfterServices(session) {
  if (session.draft.items.some((item) => item.quantity == null)) {
    return "details";
  }
  return "date";
}
function applyTap(session, id) {
  if (id.startsWith("more:")) {
    return session;
  }
  if (id.startsWith("category:")) {
    const rawSlug = id.slice("category:".length);
    const chosen = findCatalogSeedBySlug(rawSlug);
    if (rawSlug === TRAVEL_TOUR.slug) {
      const link = travelLinks()[0];
      if (!link)
        return session;
      return {
        ...withDraft(session, { categorySlug: link.categorySlug, linkedService: link.serviceSlug, typeSlug: null, items: [] }),
        step: "type"
      };
    }
    const categorySlug = chosen?.status === "archived" && chosen.redirect_slug ? chosen.redirect_slug : rawSlug;
    return {
      ...withDraft(session, {
        categorySlug,
        linkedService: null,
        typeSlug: null,
        items: []
      }),
      step: "type"
    };
  }
  if (id.startsWith("type:")) {
    const linked = session.draft.linkedService;
    if (linked && isServiceOffered(session.draft.categorySlug, linked)) {
      return {
        ...withDraft(session, { typeSlug: id.slice("type:".length), items: [{ serviceSlug: linked, quantity: null }] }),
        step: "details",
        pendingServiceLoop: false
      };
    }
    return {
      ...withDraft(session, { typeSlug: id.slice("type:".length), items: [] }),
      step: "services",
      pendingServiceLoop: true
    };
  }
  if (id === "services:done") {
    return { ...session, step: nextAfterServices(session), pendingServiceLoop: false };
  }
  if (id.startsWith("service:")) {
    const serviceSlug = id.slice("service:".length);
    if (session.draft.items.some((item) => item.serviceSlug === serviceSlug)) {
      return session;
    }
    const category = session.draft.categorySlug;
    if (!isServiceOffered(category, serviceSlug))
      return session;
    if (bookingKindOf(category, serviceSlug) === "scheduled_service") {
      return {
        ...withDraft(session, { items: [{ serviceSlug, quantity: null }] }),
        step: "details",
        pendingServiceLoop: false
      };
    }
    return withDraft(session, {
      items: [...session.draft.items, { serviceSlug, quantity: null }]
    });
  }
  if (id.startsWith("state:")) {
    return {
      ...withDraft(session, {
        stateSlug: id.slice("state:".length),
        locationSlug: null
      }),
      step: "location_place"
    };
  }
  if (id.startsWith("place:")) {
    return {
      ...withDraft(session, { locationSlug: id.slice("place:".length) }),
      step: "budget"
    };
  }
  if (id === "flight:skip") {
    return { ...withDraft(session, { flightNumber: "" }), step: "budget" };
  }
  if (id === "budget:skip") {
    return { ...withDraft(session, { budgetMaxMinor: null }), step: "mode" };
  }
  if (id === "budget:ask") {
    return session;
  }
  if (id.startsWith("mode:")) {
    const mode = id.slice("mode:".length);
    if (!isOffered(session, mode))
      return { ...session, step: "mode" };
    return {
      ...withDraft(session, { involvement: mode }),
      step: "confirm"
    };
  }
  if (id === "confirm:submit") {
    return { ...session, step: "done" };
  }
  if (id === "confirm:cancel") {
    return { ...session, step: "cancelled" };
  }
  if (id === "confirm:edit") {
    return { ...session, step: "category" };
  }
  return session;
}
function parseQuantity(text3) {
  const found = text3.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/-?\d+(?:\.\d+)?/g);
  if (found?.length !== 1)
    return null;
  const value = Number(found[0]);
  return Number.isFinite(value) && value > 0 ? value : null;
}
function parseClock(text3) {
  const match = text3.trim().toLowerCase().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!match || !match[2] && !match[3])
    return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (match[3]) {
    if (hour < 1 || hour > 12)
      return null;
    hour = hour % 12 + (match[3] === "pm" ? 12 : 0);
  }
  if (hour > 23 || minute > 59)
    return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
function askScheduledFirst(session) {
  const { categorySlug, items, startTime, venueText, flightNumber, locationSlug } = session.draft;
  if (!["location_state", "location_place", "budget", "mode", "confirm"].includes(session.step))
    return session;
  if (bookingKindOf(categorySlug, items[0]?.serviceSlug) !== "scheduled_service")
    return session;
  if (!startTime)
    return { ...session, step: "time" };
  if (!venueText)
    return { ...session, step: "pickup" };
  if (flightNumber == null)
    return { ...session, step: "flight" };
  return session.step === "budget" && !locationSlug ? { ...session, step: "location_state" } : session;
}
function fillUncounted(session) {
  const items = session.draft.items.map((item) => item.quantity == null && quantityRules(session.draft.categorySlug, item.serviceSlug).mode === "none" ? { ...item, quantity: 1 } : item);
  const filled = withDraft(session, { items });
  return session.step === "details" && !items.some((item) => item.quantity == null) ? { ...filled, step: "date" } : filled;
}
function quantityLimit(session, text3) {
  const quantity = parseQuantity(text3);
  const item = session.draft.items.find((row) => row.quantity == null);
  if (quantity == null || !item)
    return null;
  const { min, max, suggestedMax } = quantityRules(session.draft.categorySlug, item.serviceSlug);
  if (max != null && quantity > max) {
    const usual = suggestedMax != null && suggestedMax < max ? `Most jobs are up to ${suggestedMax}. ` : "";
    return `${usual}Send a number up to ${max}.`;
  }
  return min != null && quantity < min ? `Send a number from ${min}.` : null;
}
function typedChoice(text3, options) {
  const plain = (value) => ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const said = plain(text3);
  if (said.trim().length < 3)
    return null;
  const exact = options.filter((o) => plain(o.name) === said || plain(o.slug) === said);
  const found = exact.length ? exact : options.filter((o) => said.includes(plain(o.name)) || plain(o.name).includes(said) || said.includes(plain(o.slug)));
  return found.length === 1 ? found[0].slug : null;
}
function applyTypedChoice(session, text3) {
  const seed = findCatalogSeedBySlug(session.draft.categorySlug ?? "");
  if (!seed)
    return null;
  if (session.step === "type") {
    const slug2 = typedChoice(text3, (seed.types ?? []).filter((t) => t.status === "active"));
    return slug2 ? applyTap(session, `type:${slug2}`) : null;
  }
  if (session.step !== "services")
    return null;
  const slug = typedChoice(text3, (seed.services ?? []).filter((s) => s.status === "active" && isServiceOffered(session.draft.categorySlug, s.slug) && (!session.draft.typeSlug || s.type_slugs.includes(session.draft.typeSlug))));
  if (!slug)
    return null;
  const next = applyTap(session, `service:${slug}`);
  if (next === session)
    return null;
  return next.step === "services" ? { ...next, step: nextAfterServices(next), pendingServiceLoop: false } : next;
}
function resumeAtGap(session) {
  const d = session.draft;
  const step = !d.categorySlug ? "category" : !d.typeSlug ? "type" : d.items.length === 0 ? "services" : d.items.some((item) => item.quantity == null) ? "details" : !d.startDate ? "date" : !d.stateSlug ? "location_state" : !d.locationSlug ? "location_place" : !d.involvement ? "mode" : "confirm";
  return bumpAndPrompt({ ...session, step });
}
function applyText(session, text3) {
  const trimmed = text3.trim();
  if (!trimmed) {
    return session;
  }
  const chosen = applyTypedChoice(session, trimmed);
  if (chosen)
    return chosen;
  if (session.step === "category" || session.step === "type" && !session.draft.categorySlug) {
    const parsed2 = parseFreeTextRequest(trimmed);
    const next = {
      ...withDraft(session, parsed2.draftPatch),
      gaps: [...session.gaps, ...parsed2.gaps]
    };
    if (parsed2.confidence === "high" && next.draft.categorySlug && next.draft.typeSlug) {
      if (next.draft.items.length && next.draft.locationSlug && next.draft.startDate) {
        return {
          ...next,
          draft: {
            ...next.draft,
            involvement: next.draft.involvement ?? "match"
          },
          step: "confirm"
        };
      }
      if (next.draft.items.some((item) => item.quantity == null)) {
        return { ...next, step: "details" };
      }
      if (!next.draft.startDate) {
        return { ...next, step: "date" };
      }
      if (!next.draft.stateSlug) {
        return { ...next, step: "location_state" };
      }
      if (!next.draft.locationSlug) {
        return { ...next, step: "location_place" };
      }
      return { ...next, step: "budget" };
    }
    if (next.draft.categorySlug && !next.draft.typeSlug) {
      return { ...next, step: "type" };
    }
    if (next.draft.categorySlug && next.draft.typeSlug) {
      return { ...next, step: "services" };
    }
    return next;
  }
  if (session.step === "details") {
    const quantity = parseQuantity(trimmed);
    if (quantity == null || quantityLimit(session, trimmed)) {
      return session;
    }
    let filled = false;
    const items = session.draft.items.map((item) => {
      if (!filled && item.quantity == null) {
        filled = true;
        return { ...item, quantity };
      }
      return item;
    });
    const next = withDraft(session, { items });
    if (items.some((item) => item.quantity == null)) {
      return { ...next, step: "details" };
    }
    return { ...next, step: "date" };
  }
  if (session.step === "time") {
    const startTime = parseClock(trimmed);
    return startTime ? { ...withDraft(session, { startTime }), step: "pickup" } : session;
  }
  if (session.step === "pickup") {
    return trimmed.length >= 3 ? { ...withDraft(session, { venueText: trimmed.slice(0, 240) }), step: "flight" } : session;
  }
  if (session.step === "flight") {
    const skip = /^(skip|no|none)$/i.test(trimmed);
    const code = trimmed.replace(/\s+/g, "").toUpperCase();
    if (!skip && !/^(?=.*[A-Z])[A-Z0-9]{2}\d{1,4}$/.test(code))
      return session;
    return { ...withDraft(session, { flightNumber: skip ? "" : code }), step: "budget" };
  }
  if (session.step === "date") {
    const parsed2 = parseFreeTextRequest(trimmed);
    if (parsed2.draftPatch.startDate) {
      return {
        ...withDraft(session, { startDate: parsed2.draftPatch.startDate }),
        step: "location_state"
      };
    }
    return session;
  }
  if (session.step === "location_place" || session.step === "location_state") {
    const parsed2 = parseFreeTextRequest(trimmed);
    if (parsed2.draftPatch.locationSlug) {
      return {
        ...withDraft(session, {
          stateSlug: parsed2.draftPatch.stateSlug ?? session.draft.stateSlug,
          locationSlug: parsed2.draftPatch.locationSlug
        }),
        step: "budget"
      };
    }
    return session;
  }
  if (session.step === "budget") {
    const parsed2 = parseFreeTextRequest(`budget ${trimmed}`);
    if (parsed2.draftPatch.budgetMaxMinor == null && !/^(skip|no|none)$/i.test(trimmed)) {
      return session;
    }
    return {
      ...withDraft(session, {
        budgetMaxMinor: parsed2.draftPatch.budgetMaxMinor ?? null
      }),
      step: "mode"
    };
  }
  const parsed = parseFreeTextRequest(trimmed);
  if (parsed.confidence !== "low") {
    return {
      ...withDraft(session, parsed.draftPatch),
      gaps: [...session.gaps, ...parsed.gaps]
    };
  }
  return session;
}
function resolveTapId(session, rawId) {
  const { version, action } = stripReplyVersion(rawId);
  if (version == null) {
    return { action, stale: false };
  }
  const current = session.replyVersion || 1;
  return { action, stale: version !== current };
}
function advanceCapture(session, inbound, options) {
  let next = withOfferedMode({
    ...session,
    replyVersion: session.replyVersion || 1,
    // Read fresh on every message: a switch turned off mid-conversation applies at once.
    offeredModes: options?.modes ?? {}
  });
  const outbound = [];
  if (next.awaitingResumeChoice && inbound.kind === "tap") {
    const { action, stale } = resolveTapId(next, inbound.id);
    if (stale) {
      const expired = buildTextMessage("That option has expired. Do you want to resume your request or start over?");
      const choices = withVersionedIds(buildReplyButtons(expired.body, [
        { id: "session:resume", title: "Resume" },
        { id: "session:restart", title: "Restart" }
      ]), next.replyVersion);
      next = stamp(next, "assistant", choices.body);
      return {
        session: next,
        outbound: [choices],
        extracted: null,
        completed: false,
        cancelled: false
      };
    }
    if (action === "session:cancel") {
      return advanceCapture({ ...next, awaitingResumeChoice: false }, { kind: "cancel" }, options);
    }
    if (action === "session:restart") {
      const started = startCapture();
      return started;
    }
    if (action === "session:resume") {
      next = { ...next, awaitingResumeChoice: false };
      const prompted = bumpAndPrompt(next, options?.listPage ?? 0);
      next = stamp(prompted.session, "user", "Resume");
      next = stamp(next, "assistant", prompted.message.body);
      return {
        session: next,
        outbound: [prompted.message],
        extracted: null,
        completed: false,
        cancelled: false
      };
    }
  }
  const tapAction = inbound.kind === "tap" ? resolveTapId(next, inbound.id) : null;
  if (inbound.kind === "cancel" || inbound.kind === "tap" && tapAction && !tapAction.stale && (tapAction.action === "confirm:cancel" || inbound.id === "confirm:cancel")) {
    next = { ...stamp(next, "user", "Cancel"), step: "cancelled", awaitingResumeChoice: false };
    const message = buildTextMessage("Cancelled. Send a new message anytime to start again.");
    next = stamp(next, "assistant", message.body);
    return {
      session: next,
      outbound: [message],
      extracted: null,
      completed: false,
      cancelled: true
    };
  }
  if (inbound.kind === "submit" || inbound.kind === "tap" && tapAction && !tapAction.stale && (tapAction.action === "confirm:submit" || inbound.id === "confirm:submit")) {
    next = stamp(next, "user", "Submit");
    next = { ...next, step: "done", awaitingResumeChoice: false };
    const message = promptForStep(next);
    next = stamp(next, "assistant", message.body);
    return {
      session: next,
      outbound: [message],
      extracted: next.draft,
      completed: true,
      cancelled: false
    };
  }
  if (inbound.kind === "tap" && tapAction?.stale) {
    next = stamp(next, "user", inbound.title ?? inbound.id);
    const expired = buildTextMessage("That option has expired. Here is the current question again.");
    const prompted = bumpAndPrompt(next, options?.listPage ?? 0);
    next = stamp(prompted.session, "assistant", expired.body);
    next = stamp(next, "assistant", prompted.message.body);
    return {
      session: next,
      outbound: [expired, prompted.message],
      extracted: null,
      completed: false,
      cancelled: false
    };
  }
  if (inbound.kind === "edit") {
    next = stamp(next, "user", "Edit");
    next = { ...next, step: inbound.step ?? "category" };
  } else if (inbound.kind === "tap" && tapAction) {
    const action = tapAction.action;
    next = stamp(next, "user", inbound.title ?? action);
    if (action.startsWith("more:")) {
      const page = Number(action.slice("more:".length)) || 0;
      const prompted = bumpAndPrompt(next, page);
      next = stamp(prompted.session, "assistant", prompted.message.body);
      return {
        session: next,
        outbound: [prompted.message],
        extracted: null,
        completed: false,
        cancelled: false
      };
    }
    if (action === "budget:ask") {
      const message = buildTextMessage("What is your maximum budget in naira?");
      next = stamp(next, "assistant", message.body);
      return {
        session: next,
        outbound: [message],
        extracted: null,
        completed: false,
        cancelled: false
      };
    }
    next = applyTap(next, action);
  } else if (inbound.kind === "text") {
    if (isLikelyOffTopic(inbound.text) && (next.step === "category" || next.step === "type")) {
      next = stamp(next, "user", inbound.text);
      const decline = buildTextMessage(OFF_TOPIC_REPLY);
      const prompted = bumpAndPrompt(next);
      next = stamp(prompted.session, "assistant", decline.body);
      next = stamp(next, "assistant", prompted.message.body);
      return {
        session: next,
        outbound: [decline, prompted.message],
        extracted: null,
        completed: false,
        cancelled: false
      };
    }
    next = stamp(next, "user", inbound.text);
    const before = next.step;
    next = applyText(next, inbound.text);
    if (before === next.step && before === "details") {
      outbound.push(buildTextMessage(quantityLimit(next, inbound.text) ?? "Please send a number, for example 3."));
    }
    if (before === next.step && before === "time") {
      outbound.push(buildTextMessage("Try a time like 3:30pm or 15:30."));
    }
    if (before === next.step && before === "flight") {
      outbound.push(buildTextMessage("Send a flight number like AB123, or tap Skip."));
    }
    if (before === next.step && before === "date") {
      outbound.push(buildTextMessage("Try a date like 20 December."));
    }
    if (before === next.step && before === "budget") {
      outbound.push(buildTextMessage("Please send an amount in naira, for example 20000, or tap Skip."));
    }
  }
  if (next.step !== "services")
    next = fillUncounted(next);
  next = askScheduledFirst(next);
  const tapId = tapAction?.action ?? "";
  if (next.step === "services" && inbound.kind === "tap" && tapId.startsWith("service:")) {
    const prompted = bumpAndPrompt(next);
    outbound.push(prompted.message);
    next = prompted.session;
  } else if (next.step !== "done" && next.step !== "cancelled") {
    const prompted = bumpAndPrompt(next, options?.listPage ?? 0);
    outbound.push(prompted.message);
    next = prompted.session;
  } else {
    outbound.push(promptForStep(next));
  }
  for (const message of outbound) {
    next = stamp(next, "assistant", message.body);
  }
  return {
    session: next,
    outbound,
    extracted: next.step === "done" ? next.draft : null,
    completed: next.step === "done",
    cancelled: next.step === "cancelled"
  };
}
function startCapture(seeds) {
  void seeds;
  const session = createCaptureSession();
  const prompted = bumpAndPrompt(session);
  const stamped = stamp(prompted.session, "assistant", prompted.message.body);
  return {
    session: stamped,
    outbound: [prompted.message],
    extracted: null,
    completed: false,
    cancelled: false
  };
}
function promptResumeOrRestart(session) {
  const version = (session.replyVersion || 1) + 1;
  const message = withVersionedIds(buildReplyButtons("Your draft is still saved. Do you want to resume where you left off, or start over?", [
    { id: "session:resume", title: "Resume" },
    { id: "session:restart", title: "Restart" }
  ]), version);
  const next = stamp({ ...session, replyVersion: version, awaitingResumeChoice: true }, "assistant", message.body);
  return {
    session: next,
    outbound: [message],
    extracted: null,
    completed: false,
    cancelled: false
  };
}
function promptContinueRequest(session) {
  const version = (session.replyVersion || 1) + 1;
  const message = withVersionedIds(buildReplyButtons("Continue your request? What you told us is saved.", [
    { id: "session:resume", title: "Continue" },
    { id: "session:restart", title: "Start over" },
    { id: "session:cancel", title: "Cancel" }
  ]), version);
  const next = stamp({ ...session, replyVersion: version, awaitingResumeChoice: true }, "assistant", message.body);
  return { session: next, outbound: [message], extracted: null, completed: false, cancelled: false };
}
function isSessionStale(session, now = /* @__PURE__ */ new Date(), hours = 24) {
  const updated = Date.parse(session.updatedAt);
  if (!Number.isFinite(updated)) {
    return false;
  }
  return now.getTime() - updated > hours * 60 * 60 * 1e3;
}

// packages/conversation/dist/create-request.js
function shortSummary(draft) {
  const services = draft.items.map((item) => quantityPhrase(draft.categorySlug, item.serviceSlug, item.quantity)).join(", ");
  return [
    `${draft.categorySlug ?? "Category"} \xB7 ${draft.typeSlug ?? "Type"}`,
    services || "No services",
    `${draft.startDate ?? "Date TBD"} \xB7 ${draft.locationSlug ?? "Location TBD"}`
  ].join(" \xB7 ");
}
function formatDraftSummaryLines(draft) {
  const services = draft.items.map((item) => quantityPhrase(draft.categorySlug, item.serviceSlug, item.quantity)).join(" \xB7 ");
  return [
    `\u2022 ${draft.categorySlug ?? "Category"} \xB7 ${draft.typeSlug ?? "Type"}`,
    `\u2022 ${services || "No services"}`,
    `\u2022 ${draft.startDate ?? "Date TBD"} \xB7 ${draft.locationSlug ?? "Location TBD"}`,
    draft.budgetMaxMinor != null ? `\u2022 Budget up to \u20A6${Math.round(draft.budgetMaxMinor / 100).toLocaleString("en-NG")}` : "\u2022 Budget not set",
    `\u2022 Mode: ${draft.involvement ?? "match"}`
  ].join("\n");
}
function buildRequestRef(seed) {
  const raw = seed?.replace(/[^a-zA-Z0-9]/g, "").toUpperCase() ?? Math.random().toString(36).slice(2, 8).toUpperCase();
  return `WA-${raw.slice(0, 6).padEnd(6, "0")}`;
}
function draftToNeedPayload(draft, catalogVersion = 0) {
  if (!draft.categorySlug || !draft.typeSlug || draft.items.length === 0 || !draft.startDate || !draft.stateSlug || !draft.locationSlug || !draft.involvement) {
    return null;
  }
  const items = draft.items.filter((item) => item.quantity != null && item.quantity > 0).map((item) => ({
    serviceSlug: item.serviceSlug,
    quantity: item.quantity,
    attributes: draft.flightNumber ? { flight_number: draft.flightNumber } : {}
  }));
  if (items.length === 0) {
    return null;
  }
  return {
    catalogVersion,
    categorySlug: draft.categorySlug,
    typeSlug: draft.typeSlug,
    items,
    attributes: {},
    startDate: draft.startDate,
    endDate: "",
    startTime: draft.startTime ?? "",
    stateSlug: draft.stateSlug,
    locationSlug: draft.locationSlug,
    venueText: draft.venueText ?? "",
    budgetMinMinor: null,
    budgetMaxMinor: draft.budgetMaxMinor,
    involvement: draft.involvement,
    summary: shortSummary(draft)
  };
}
function buildCreateRequestRow(input) {
  const needPayload = draftToNeedPayload(input.draft, input.catalogVersion ?? 0);
  if (!needPayload) {
    return null;
  }
  return {
    requestSource: "whatsapp",
    buyerUserId: input.buyerUserId ?? null,
    whatsappBuyerId: input.whatsappBuyerId,
    whatsappIdentityId: input.whatsappIdentityId,
    categorySlug: needPayload.categorySlug,
    areaSlug: needPayload.locationSlug,
    budgetMaxMinor: needPayload.budgetMaxMinor,
    currency: "NGN",
    status: "active",
    needPayload,
    requestRef: buildRequestRef()
  };
}
function confirmationMessage(input) {
  const base = input.siteUrl.replace(/\/$/, "");
  const path = input.viewPath ?? `/app/requests/`;
  const link = `${base}${path.startsWith("/") ? path : `/${path}`}`;
  const detail = input.summaryLines?.trim() || input.summary;
  return [
    `ASKALERT`,
    `Request ${input.requestRef} received.`,
    "Please confirm your ask:",
    detail,
    "We are contacting vendors and will update you here.",
    `View: ${link}`
  ].join("\n\n");
}

// packages/conversation/dist/normalise-transcript.js
var modelSchema = external_exports.object({
  text: external_exports.string().max(4e3).optional(),
  categorySlug: external_exports.string().nullable().optional(),
  typeSlug: external_exports.string().nullable().optional(),
  serviceSlug: external_exports.string().nullable().optional(),
  locationSlug: external_exports.string().nullable().optional(),
  quantity: external_exports.number().int().positive().max(1e5).nullable().optional(),
  startDate: external_exports.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
}).strict();
function allowed(value, list) {
  if (!value)
    return null;
  return list.includes(value) ? value : null;
}
async function normaliseTranscript(text3, catalogContext, client) {
  const original = text3.trim().slice(0, 4e3);
  const empty = {
    text: original,
    categorySlug: null,
    typeSlug: null,
    serviceSlug: null,
    locationSlug: null,
    quantity: null,
    startDate: null,
    confirm: true
  };
  if (!client || !original)
    return empty;
  const system = [
    "You clean up a speech-to-text transcript for an AskAlert buyer request.",
    "Return JSON only. Keys: text, categorySlug, typeSlug, serviceSlug, locationSlug, quantity, startDate.",
    "text is the corrected sentence. Fix mis-heard service and place names.",
    "Use ONLY ids from the lists. If you are not sure, use null. Never invent an id.",
    "quantity is a positive integer or null. startDate is YYYY-MM-DD or null.",
    `Categories: ${JSON.stringify(catalogContext.categories)}`,
    `Types: ${JSON.stringify(catalogContext.types)}`,
    `Services: ${JSON.stringify(catalogContext.services)}`,
    `Locations: ${JSON.stringify(catalogContext.locations)}`
  ].join("\n");
  try {
    const raw = await client.completeJson({ system, user: original });
    const parsed = modelSchema.safeParse(raw);
    if (!parsed.success)
      return empty;
    return {
      text: (parsed.data.text ?? original).trim().slice(0, 4e3) || original,
      categorySlug: allowed(parsed.data.categorySlug, catalogContext.categories),
      typeSlug: allowed(parsed.data.typeSlug, catalogContext.types),
      serviceSlug: allowed(parsed.data.serviceSlug, catalogContext.services),
      locationSlug: allowed(parsed.data.locationSlug, catalogContext.locations),
      quantity: parsed.data.quantity ?? null,
      startDate: parsed.data.startDate ?? null,
      confirm: true
    };
  } catch {
    return empty;
  }
}

// packages/whatsapp-inbound/src/claude-freetext.ts
async function parseFreeTextWithOptionalClaude(text3, client) {
  const heuristic = parseFreeTextRequest(text3);
  if (!client || heuristic.confidence === "high") {
    return heuristic;
  }
  const options = constrainedOptionsForPrompt();
  const system = [
    "You extract AskAlert marketplace request fields from messy buyer text.",
    "Return JSON only with keys from: categorySlug, typeSlug, items[{serviceSlug,quantity}], startDate, stateSlug, locationSlug, budgetMaxMinor, involvement.",
    "Use ONLY ids from the provided option lists. Never invent slugs.",
    "budgetMaxMinor is integer kobo (naira * 100). involvement is match|relay|assist|autopilot.",
    `Categories: ${JSON.stringify(options.categories.slice(0, 40))}`,
    `Types: ${JSON.stringify(options.types.slice(0, 80))}`,
    `Services: ${JSON.stringify(options.services.slice(0, 120))}`,
    `Locations: ${JSON.stringify(options.locations.slice(0, 80))}`
  ].join("\n");
  try {
    const patch = await client.completeJson({ system, user: text3 });
    if (!patch) {
      return heuristic;
    }
    return {
      draftPatch: { ...heuristic.draftPatch, ...patch },
      gaps: heuristic.gaps,
      confidence: "medium",
      notes: [...heuristic.notes, "claude_enriched"]
    };
  } catch {
    return heuristic;
  }
}

// packages/whatsapp-inbound/src/map-capture.ts
function inboundEventToCapture(event) {
  if (event.kind === "interactive_button" || event.kind === "interactive_list") {
    if (!event.replyId) {
      return null;
    }
    return { kind: "tap", id: event.replyId, title: event.text };
  }
  if (event.kind === "text") {
    const text3 = (event.text ?? "").trim();
    if (!text3) {
      return null;
    }
    const lower = text3.toLowerCase();
    if (lower === "cancel" || lower === "stop capture") {
      return { kind: "cancel" };
    }
    return { kind: "text", text: text3 };
  }
  if (event.kind === "flow_reply" && event.text) {
    return { kind: "text", text: event.text };
  }
  if (event.kind === "location" && event.text) {
    return { kind: "text", text: event.text };
  }
  if (event.kind === "image" || event.kind === "document" || event.kind === "video") {
    return { kind: "text", text: event.text?.trim() || "[media]" };
  }
  if (event.kind === "audio") {
    const spoken = event.text?.trim();
    if (spoken && spoken !== "[voice note]") {
      return { kind: "text", text: spoken };
    }
    return { kind: "text", text: "[voice note]" };
  }
  return null;
}

// packages/whatsapp-inbound/src/entitlement-gate.ts
var LINK_OUT_COOLDOWN_MS = 24 * 60 * 60 * 1e3;
function linkOutBody(options) {
  const site = options.config.siteUrl.replace(/\/$/, "");
  if (options.linkedAccount) {
    return `You've used your Free plan requests for this month. To upgrade, see the plans: ${site}/app/plan/`;
  }
  if (options.linkOutBodyTemplate) {
    return options.linkOutBodyTemplate.replace(/\{\{site_url\}\}/g, site);
  }
  return `Thanks for messaging AskAlert. Sign in to continue on WhatsApp: ${site}/auth/sign-in/`;
}
function cooldownOrLinkOut(options) {
  const last = options.linkOutSentAt ? Date.parse(options.linkOutSentAt) : NaN;
  if (Number.isFinite(last) && options.now.getTime() - last < LINK_OUT_COOLDOWN_MS) {
    return { action: "silent" };
  }
  return {
    action: "link_out",
    body: linkOutBody(options)
  };
}
function decideEntitlementGate(options) {
  const now = options.now ?? /* @__PURE__ */ new Date();
  const pilot = options.pilotOverride || options.config.pilotCaptureOverride;
  if (options.planState) {
    const decision = checkEntitlement(options.planState, "start_request", { now });
    if (decision.outcome === "allow" || decision.outcome === "warn_at_80") {
      return { action: "run_capture" };
    }
    return cooldownOrLinkOut({ ...options, now });
  }
  if (options.linkedAccount) {
    return cooldownOrLinkOut({ ...options, now });
  }
  const allowance = (options.newUserFreeRequests ?? 0) + (options.referralCredits ?? 0);
  const used = options.freeRequestsUsed ?? 0;
  if (allowance > 0 && used < allowance) {
    return { action: "run_capture", usesFreeAllowance: true };
  }
  if (pilot) {
    return { action: "run_capture" };
  }
  return cooldownOrLinkOut({ ...options, now });
}

// packages/whatsapp-inbound/src/outbox-status.ts
function initialOutboxStatus(config, phoneE164) {
  if (config.replyMode === "off") {
    return "skipped";
  }
  if (!config.liveEnabled || config.replyMode === "shadow") {
    return "shadow";
  }
  if (config.replyMode === "allowlist") {
    const allowed2 = config.allowlist.map((n) => n.replace(/\D/g, ""));
    const digits2 = phoneE164.replace(/\D/g, "");
    return allowed2.includes(digits2) ? "queued" : "skipped";
  }
  if (config.replyMode === "live") {
    return "queued";
  }
  return "skipped";
}
function parseAllowlist(raw) {
  if (!raw?.trim()) {
    return [];
  }
  return raw.split(/[,\s]+/).map((part) => part.trim()).filter(Boolean);
}
function parseReplyMode(raw) {
  if (raw === "off" || raw === "shadow" || raw === "allowlist" || raw === "live") {
    return raw;
  }
  return "shadow";
}

// packages/whatsapp-inbound/src/log-safe.ts
var PHONE_LIKE = /\+?\d[\d\s\-().]{7,}\d/g;
var EMAIL_LIKE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
function sanitizeForLog(value) {
  return value.replace(PHONE_LIKE, "[redacted]").replace(EMAIL_LIKE, "[redacted]");
}
function assertLogSafe(fields) {
  const out = {};
  for (const [key, raw] of Object.entries(fields)) {
    if (typeof raw === "string") {
      out[key] = sanitizeForLog(raw);
    } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      out[key] = assertLogSafe(raw);
    } else {
      out[key] = raw;
    }
  }
  return out;
}

// packages/channels/dist/mask-contact.js
var DIGIT_WORDS = {
  zero: "0",
  oh: "0",
  o: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9"
};
var MASK = "[hidden]";
var ALLOWED_LINK_HOSTS = /* @__PURE__ */ new Set([
  "askalert.com",
  "www.askalert.com",
  "admin.askalert.com"
]);
function isAllowedAskAlertUrl(raw) {
  try {
    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const host = new URL(withProtocol).hostname.toLowerCase();
    return ALLOWED_LINK_HOSTS.has(host);
  } catch {
    return false;
  }
}
var HANDLE_STOP = "down|up|not|the|a|an|my|your|on|off|fine|ok|okay|working|same|available|open|there|here|this|that|faster|better|easier|slow|free|bad|good|broken|busy|for|to|and|or|is|na|now|pot|later|tomorrow|today|yesterday|page|story|stories|post|posts|reel|reels|photo|photos|picture|pictures|pics|shot|shots|video|videos|live|account|handle|username|number|message|chat|group|link|app|too|also|please|abeg|just|yet|new|old|gone|private|public|hacked|back|nice|dead|blocked|updated|active|tonight|morning|week|weekend|full|empty|looking|verified";
var NAME = `@?(?!(?:${HANDLE_STOP})(?![a-z0-9._]))[a-z0-9._]{3,}`;
var HANDLE_FORMS = [
  new RegExp(`()(?<![a-z])(?:instagram|insta|snapchat|snap|ig)\\s*(?:[:=]|\\s[-\u2013\u2014]\\s)\\s*${NAME}`, "gi"),
  new RegExp(`((?<![a-z])(?:my|our|add|follow|me\\s+on)\\s+(?:insta|ig|snap)\\s+(?:(?:is|na)\\s+)?)${NAME}`, "gi"),
  new RegExp(`(^\\s*|[.!?,;:]\\s*)(?:insta|ig|snap)\\s+${NAME}(?=\\s*(?:$|[.!?,;]))`, "gi"),
  new RegExp(`((?<![a-z])(?:whats\\s?app|wa)\\s+(?:user\\s?name|handle)\\s*(?:is\\s|:|=)\\s*)@?[a-z0-9._]{3,}`, "gi")
];
function replaceDigitLookalikes(input) {
  return input.replace(/[Oo]/g, "0").replace(/[Il|]/g, "1").replace(/[Ss]/g, "5").replace(/[Bb]/g, "8");
}
function expandSpelledDigits(input) {
  return input.replace(/\b(?:zero|oh|o|one|two|three|four|five|six|seven|eight|nine)(?:[\s\-.]*(?:zero|oh|o|one|two|three|four|five|six|seven|eight|nine)){6,}\b/gi, (match) => {
    const parts = match.toLowerCase().split(/[\s\-.]+/).filter(Boolean);
    return parts.map((part) => DIGIT_WORDS[part] ?? "").join("");
  });
}
function normalizeForPhoneScan(input) {
  return replaceDigitLookalikes(expandSpelledDigits(input));
}
function collectPhoneMatches(text3) {
  const patterns = [
    /\+?\s*234[\s.\-]*\(?(?:0)?[\s.\-]*[789](?:[\s.\-]*\d){9}\b/gi,
    /(?<!\d)0[\s.\-]*[789][\s.\-]*[01](?:[\s.\-]*\d){8}\b/gi,
    /(?<!\d)(?:\+?234|0)[789][01]\d{8}\b/gi
  ];
  const found = /* @__PURE__ */ new Set();
  for (const pattern of patterns) {
    for (const match of text3.matchAll(pattern)) {
      if (match[0]) {
        found.add(match[0]);
      }
    }
  }
  return [...found];
}
function phoneWindowPattern(compactDigits) {
  const body = compactDigits.split("").map((digit) => {
    if (digit === "0") {
      return "[0Oo]";
    }
    if (digit === "1") {
      return "[1Il|]";
    }
    if (digit === "5") {
      return "[5Ss]";
    }
    if (digit === "8") {
      return "[8Bb]";
    }
    return digit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }).join("[\\s.\\-()]*");
  return new RegExp(body, "i");
}
function restoreKeptPhones(text3, kept) {
  return kept.reduce((out, value, index) => out.split(String.fromCharCode(58201 + index)).join(value), text3);
}
function maskContactDetails(text3) {
  let next = text3;
  const reasons = /* @__PURE__ */ new Set();
  const emailRe = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
  if (emailRe.test(next)) {
    next = next.replace(emailRe, MASK);
    reasons.add("email");
  }
  const urlRe = /(?:https?:\/\/|www\.)[^\s<>"']+/gi;
  next = next.replace(urlRe, (match) => {
    if (isAllowedAskAlertUrl(match)) {
      return match;
    }
    reasons.add("link");
    return MASK;
  });
  const withoutIds = replaceWhatsAppUserIds(next, MASK);
  if (withoutIds !== next) {
    next = withoutIds;
    reasons.add("social");
  }
  const handleRe = /(^|[\s(])[@#][A-Za-z0-9._]{2,}\b/g;
  if (handleRe.test(next)) {
    next = next.replace(handleRe, `$1${MASK}`);
    reasons.add("social");
  }
  for (const form of HANDLE_FORMS) {
    next = next.replace(form, (_match, lead) => {
      reasons.add("social");
      return `${lead}${MASK}`;
    });
  }
  const phraseRe = /\b(?:call\s*me|dm\s*me|text\s*me|whatsapp\s*me|wa\s*me|hit\s*me\s*up|ping\s*me|reach\s*me)\b/gi;
  if (phraseRe.test(next)) {
    next = next.replace(phraseRe, MASK);
    reasons.add("phrase");
  }
  const scanTargets = [next, normalizeForPhoneScan(next)];
  for (const target of scanTargets) {
    for (const raw of collectPhoneMatches(target)) {
      if (next.includes(raw)) {
        next = next.split(raw).join(MASK);
        reasons.add("phone");
        continue;
      }
      const compact = raw.replace(/[\s.\-()+]/g, "");
      if (compact.length < 10) {
        continue;
      }
      const windowRe = phoneWindowPattern(compact);
      if (windowRe.test(next)) {
        next = next.replace(windowRe, MASK);
        reasons.add("phone");
      }
    }
  }
  const spelled = expandSpelledDigits(next);
  if (spelled !== next) {
    for (const phone of collectPhoneMatches(spelled)) {
      next = spelled.split(phone).join(MASK);
      reasons.add("phone");
    }
  }
  return {
    text: next,
    masked: reasons.size > 0,
    reasons: [...reasons]
  };
}

// packages/channels/dist/whatsapp/send-gate.js
function digits(value) {
  return value.replace(/\D/g, "");
}
function isAllowlisted(allowlist, phone) {
  const want = digits(phone);
  if (!want)
    return false;
  for (const entry of allowlist)
    if (digits(entry) === want)
      return true;
  return false;
}

// packages/channels/dist/whatsapp/templates/types.js
var templateStatusSchema = external_exports.enum([
  "draft",
  "submitted",
  "approved",
  "rejected",
  "paused",
  "disabled"
]);
var templateButtonSchema = external_exports.discriminatedUnion("type", [
  external_exports.object({ type: external_exports.literal("url"), text: external_exports.string().min(1).max(25), url: external_exports.string().url() }),
  external_exports.object({ type: external_exports.literal("quick_reply"), text: external_exports.string().min(1).max(25) })
]);
var whatsappTemplateSchema = external_exports.object({
  id: external_exports.string().optional(),
  name: external_exports.string().regex(/^[a-z0-9_]+$/),
  languageCode: external_exports.string().min(2).max(10),
  category: external_exports.enum(["UTILITY", "MARKETING"]),
  body: external_exports.string().min(1).max(1024),
  variableNames: external_exports.array(external_exports.string().min(1)),
  buttons: external_exports.array(templateButtonSchema).default([]),
  exampleValues: external_exports.record(external_exports.string()).default({}),
  audience: external_exports.enum(["buyer", "vendor", "both"]),
  notificationEvent: external_exports.string().nullable().optional(),
  planRequirement: external_exports.string().nullable().optional(),
  status: templateStatusSchema,
  metaTemplateId: external_exports.string().nullable().optional(),
  rejectionReason: external_exports.string().nullable().optional(),
  lastSyncedAt: external_exports.string().nullable().optional(),
  sendCount: external_exports.number().int().nonnegative().optional(),
  failureCount: external_exports.number().int().nonnegative().optional(),
  consecutiveTemplateErrors: external_exports.number().int().nonnegative().optional()
});

// packages/channels/dist/whatsapp/ask-relay.js
function parseLeadAskButtonReply(replyId) {
  const trimmed = replyId.trim();
  if (trimmed === "lead:ask") {
    return { leadId: null };
  }
  const match = /^lead:ask:([0-9a-f-]{36})$/i.exec(trimmed);
  if (!match) {
    return null;
  }
  return { leadId: match[1] };
}
function parseLeadPickButtonReply(replyId) {
  const match = /^lead:pick:([0-9a-f-]{36})$/i.exec(replyId.trim());
  if (!match) {
    return null;
  }
  return { leadId: match[1] };
}
function parseLeadActionButtonReply(replyId) {
  const trimmed = replyId.trim();
  const scoped = /^lead:(quote|decline|rate_card):([0-9a-f-]{36})$/i.exec(trimmed);
  if (scoped) {
    return {
      action: scoped[1].toLowerCase(),
      leadId: scoped[2]
    };
  }
  if (trimmed === "lead:quote") {
    return { action: "quote", leadId: null };
  }
  if (trimmed === "lead:decline") {
    return { action: "decline", leadId: null };
  }
  if (trimmed === "lead:rate_card") {
    return { action: "rate_card", leadId: null };
  }
  return null;
}
function buildVendorAskTypePrompt() {
  return "Type your question for the buyer. Keep it short \u2014 no phone numbers.";
}

// packages/channels/dist/whatsapp/media/policy.js
var mediaKindSchema = external_exports.enum(["image", "audio", "document", "video"]);
var mediaConfigSchema = external_exports.object({
  retentionDays: external_exports.number().int().positive().default(30),
  maxImageBytes: external_exports.number().int().positive().default(5 * 1024 * 1024),
  maxAudioBytes: external_exports.number().int().positive().default(16 * 1024 * 1024),
  maxDocumentBytes: external_exports.number().int().positive().default(16 * 1024 * 1024),
  maxVideoBytes: external_exports.number().int().positive().default(16 * 1024 * 1024),
  maxPhotosPerRequest: external_exports.number().int().positive().default(4),
  dailySttCap: external_exports.number().int().nonnegative().default(20),
  mediaPerHour: external_exports.number().int().positive().default(30),
  signedUrlSeconds: external_exports.number().int().positive().default(300),
  downloadTimeoutMs: external_exports.number().int().positive().default(15e3),
  lowConfidenceBelow: external_exports.number().min(0).max(1).default(0.6),
  thumbMaxBytes: external_exports.number().int().positive().default(18e4)
}).strict();
var DEFAULT_MEDIA_CONFIG = mediaConfigSchema.parse({});
var ALLOWED_MIME = {
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
  "audio/ogg": "audio",
  "audio/mpeg": "audio",
  "audio/mp4": "audio",
  "audio/aac": "audio",
  "audio/amr": "audio",
  "audio/opus": "audio",
  "video/mp4": "video",
  "video/3gpp": "video",
  "application/pdf": "document",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "document"
};
var BLOCKED_MIME = /* @__PURE__ */ new Set([
  "application/x-msdownload",
  "application/x-msdos-program",
  "application/x-executable",
  "application/x-dosexec",
  "application/vnd.microsoft.portable-executable",
  "application/x-sh",
  "application/x-bat",
  "text/x-shellscript",
  "application/java-archive",
  "application/x-httpd-php"
]);
function normalizeMime(mime) {
  return (mime ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}
function maxBytesForKind(config, kind) {
  switch (kind) {
    case "image":
      return config.maxImageBytes;
    case "audio":
      return config.maxAudioBytes;
    case "document":
      return config.maxDocumentBytes;
    case "video":
      return config.maxVideoBytes;
  }
}
function acceptMediaType(mime, config = DEFAULT_MEDIA_CONFIG) {
  const mimeType = normalizeMime(mime);
  if (!mimeType || BLOCKED_MIME.has(mimeType)) {
    return {
      ok: false,
      code: BLOCKED_MIME.has(mimeType) ? "executable" : "disallowed",
      message: "That file type is not supported. Please send a photo, voice note, PDF, or document."
    };
  }
  const kind = ALLOWED_MIME[mimeType];
  if (!kind) {
    return {
      ok: false,
      code: "disallowed",
      message: "That file type is not supported. Please send a photo, voice note, PDF, or document."
    };
  }
  return { ok: true, kind, mimeType, maxBytes: maxBytesForKind(config, kind) };
}
function looksExecutable(bytes) {
  if (bytes.length >= 2 && bytes[0] === 77 && bytes[1] === 90)
    return true;
  if (bytes.length >= 4 && bytes[0] === 127 && bytes[1] === 69 && bytes[2] === 76 && bytes[3] === 70) {
    return true;
  }
  if (bytes.length >= 2 && bytes[0] === 35 && bytes[1] === 33)
    return true;
  return false;
}
function safeLabel(kind) {
  switch (kind) {
    case "image":
      return "Photo";
    case "audio":
      return "Voice note";
    case "document":
      return "Document";
    case "video":
      return "Video";
  }
}
function safeOutboundFilename(mimeType) {
  switch (normalizeMime(mimeType)) {
    case "image/png":
      return "photo.png";
    case "image/webp":
      return "photo.webp";
    case "image/jpeg":
      return "photo.jpg";
    case "application/pdf":
      return "document.pdf";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return "document.docx";
    default:
      return "file.bin";
  }
}
function inboundStoragePath(threadId, messageId, part) {
  return `${threadId}/${messageId}/${part}`;
}
function politeMediaMessage(code) {
  switch (code) {
    case "oversize":
      return "That file is too large. Please send a smaller photo, voice note, or document.";
    case "disallowed":
    case "executable":
      return "That file type is not supported. Please send a photo, voice note, PDF, or document.";
    case "rate_limited":
      return "You have sent too many files. Please wait a little, then try again.";
    case "expired":
    case "failed":
    case "checksum_mismatch":
    case "timeout":
      return "We could not open that file. Please send it again.";
    case "low_confidence":
      return "Low quality, please confirm the service, quantity, date and location. I am not sure I heard that clearly.";
    default:
      return "We could not open that file. Please send it again.";
  }
}

// packages/channels/dist/whatsapp/media/checksum.js
function toArrayBuffer(bytes) {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}
async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(bytes));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function checksumMatches(actualHex, hint) {
  const raw = (hint ?? "").trim();
  if (!raw)
    return true;
  if (raw.toLowerCase() === actualHex)
    return true;
  try {
    const decoded = Uint8Array.from(atob(raw), (char) => char.charCodeAt(0));
    return bytesToHex(decoded) === actualHex;
  } catch {
    return false;
  }
}

// packages/channels/dist/whatsapp/media/exif.js
function concat(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
function stripJpegMetadata(bytes) {
  if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216)
    return bytes;
  const parts = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 4 < bytes.length) {
    if (bytes[i] !== 255) {
      parts.push(bytes.subarray(i));
      return concat(parts);
    }
    const marker = bytes[i + 1] ?? 0;
    if (marker === 217 || marker === 218) {
      parts.push(bytes.subarray(i));
      return concat(parts);
    }
    if (marker === 216 || marker >= 208 && marker <= 215) {
      parts.push(bytes.subarray(i, i + 2));
      i += 2;
      continue;
    }
    const length = (bytes[i + 2] ?? 0) << 8 | (bytes[i + 3] ?? 0);
    if (length < 2 || i + 2 + length > bytes.length) {
      parts.push(bytes.subarray(i));
      return concat(parts);
    }
    const drop = marker === 225 || marker === 254;
    if (!drop)
      parts.push(bytes.subarray(i, i + 2 + length));
    i += 2 + length;
  }
  if (i < bytes.length)
    parts.push(bytes.subarray(i));
  return concat(parts);
}
function readUint32(bytes, offset) {
  return (bytes[offset] ?? 0) << 24 | (bytes[offset + 1] ?? 0) << 16 | (bytes[offset + 2] ?? 0) << 8 | (bytes[offset + 3] ?? 0);
}
function chunkType(bytes, offset) {
  return String.fromCharCode(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, bytes[offset + 2] ?? 0, bytes[offset + 3] ?? 0);
}
var PNG_DROP = /* @__PURE__ */ new Set(["eXIf", "tEXt", "iTXt", "zTXt"]);
function stripPngMetadata(bytes) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8 || signature.some((value, index) => bytes[index] !== value))
    return bytes;
  const parts = [bytes.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= bytes.length) {
    const length = readUint32(bytes, i);
    const type = chunkType(bytes, i + 4);
    const chunkEnd = i + 12 + length;
    if (length < 0 || chunkEnd > bytes.length) {
      parts.push(bytes.subarray(i));
      return concat(parts);
    }
    if (!PNG_DROP.has(type))
      parts.push(bytes.subarray(i, chunkEnd));
    i = chunkEnd;
    if (type === "IEND")
      break;
  }
  return concat(parts);
}
function stripWebpMetadata(bytes) {
  if (bytes.length < 12 || chunkType(bytes, 0) !== "RIFF" || chunkType(bytes, 8) !== "WEBP")
    return bytes;
  const parts = [bytes.slice(0, 12)];
  let i = 12;
  while (i + 8 <= bytes.length) {
    const type = chunkType(bytes, i);
    const size = ((bytes[i + 4] ?? 0) | (bytes[i + 5] ?? 0) << 8 | (bytes[i + 6] ?? 0) << 16) + (bytes[i + 7] ?? 0) * 16777216;
    const end = Math.min(i + 8 + size + size % 2, bytes.length);
    if (type !== "EXIF" && type !== "XMP ") {
      const chunk = bytes.slice(i, end);
      if (type === "VP8X" && chunk.length > 8)
        chunk[8] = (chunk[8] ?? 0) & ~12;
      parts.push(chunk);
    }
    i = end;
  }
  const out = concat(parts);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}
function stripImageMetadata(bytes, mimeType) {
  if (mimeType === "image/jpeg")
    return stripJpegMetadata(bytes);
  if (mimeType === "image/png")
    return stripPngMetadata(bytes);
  if (mimeType === "image/webp")
    return stripWebpMetadata(bytes);
  return bytes;
}

// packages/channels/dist/whatsapp/media/download.js
function graphMediaUrl(options, mediaId) {
  return `https://graph.facebook.com/${options.graphVersion}/${mediaId}`;
}
async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
async function readMeta(options, mediaId, timeoutMs) {
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchWithTimeout(fetchImpl, graphMediaUrl(options, mediaId), { headers: { Authorization: `Bearer ${options.accessToken}` } }, timeoutMs);
    if (response.status === 404)
      return { ok: false, code: "expired", retryable: false };
    if (response.status === 429 || response.status >= 500) {
      return { ok: false, code: "unavailable", retryable: true };
    }
    if (!response.ok)
      return { ok: false, code: "unavailable", retryable: false };
    const body = await response.json().catch(() => null);
    if (!body?.url)
      return { ok: false, code: "expired", retryable: false };
    return {
      ok: true,
      meta: {
        url: body.url,
        mimeType: normalizeMime(body.mime_type),
        fileSize: typeof body.file_size === "number" ? body.file_size : null,
        sha256: body.sha256
      }
    };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return { ok: false, code: aborted ? "timeout" : "unavailable", retryable: !aborted };
  }
}
async function readBytes(options, url, timeoutMs, maxBytes) {
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchWithTimeout(fetchImpl, url, { headers: { Authorization: `Bearer ${options.accessToken}` } }, timeoutMs);
    if (response.status === 404)
      return { ok: false, code: "expired", retryable: true };
    if (response.status === 429 || response.status >= 500) {
      return { ok: false, code: "unavailable", retryable: true };
    }
    if (!response.ok)
      return { ok: false, code: "unavailable", retryable: false };
    const lengthHeader = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(lengthHeader) && lengthHeader > maxBytes) {
      return { ok: false, code: "oversize", retryable: false };
    }
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes)
      return { ok: false, code: "oversize", retryable: false };
    return { ok: true, bytes: buffer };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return { ok: false, code: aborted ? "timeout" : "unavailable", retryable: !aborted };
  }
}
async function downloadWhatsAppMedia(options, input) {
  const timeoutMs = input.timeoutMs ?? options.timeoutMs ?? 15e3;
  let meta = await readMeta(options, input.mediaId, timeoutMs);
  if (!meta.ok && meta.retryable) {
    meta = await readMeta(options, input.mediaId, timeoutMs);
  }
  if (!meta.ok)
    return meta;
  if (meta.meta.fileSize != null && meta.meta.fileSize > input.maxBytes) {
    return { ok: false, code: "oversize", retryable: false };
  }
  if (input.allowMime && meta.meta.mimeType && !input.allowMime(meta.meta.mimeType)) {
    return { ok: false, code: "disallowed", retryable: false };
  }
  let bytes = await readBytes(options, meta.meta.url, timeoutMs, input.maxBytes);
  if (!bytes.ok && bytes.code === "expired") {
    meta = await readMeta(options, input.mediaId, timeoutMs);
    if (!meta.ok)
      return { ok: false, code: "expired", retryable: false };
    bytes = await readBytes(options, meta.meta.url, timeoutMs, input.maxBytes);
  } else if (!bytes.ok && bytes.retryable) {
    bytes = await readBytes(options, meta.meta.url, timeoutMs, input.maxBytes);
  }
  if (!bytes.ok)
    return bytes;
  return {
    ok: true,
    bytes: bytes.bytes,
    mimeType: meta.meta.mimeType,
    byteSize: bytes.bytes.byteLength,
    sha256: meta.meta.sha256
  };
}

// packages/channels/dist/whatsapp/media/chat-media.js
var EXT = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "audio/webm": "webm"
};
function sniffChatMedia(bytes) {
  const at = (offset, text3) => [...text3].every((char, i) => bytes[offset + i] === char.charCodeAt(0));
  const image = (mimeType) => ({ kind: "image", mimeType });
  const voice = (mimeType) => ({ kind: "voice", mimeType });
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return image("image/jpeg");
  if (bytes[0] === 137 && at(1, "PNG\r\n"))
    return image("image/png");
  if (at(0, "RIFF") && at(8, "WEBP"))
    return image("image/webp");
  if (at(0, "OggS"))
    return voice("audio/ogg");
  if (bytes[0] === 26 && bytes[1] === 69 && bytes[2] === 223 && bytes[3] === 163)
    return voice("audio/webm");
  if (at(0, "#!AMR"))
    return voice("audio/amr");
  if (at(4, "ftypM4A") || at(4, "ftypmp42") || at(4, "ftypisom"))
    return voice("audio/mp4");
  if (bytes[0] === 255 && ((bytes[1] ?? 0) & 246) === 240)
    return voice("audio/aac");
  if (at(0, "ID3") || bytes[0] === 255 && ((bytes[1] ?? 0) & 224) === 224)
    return voice("audio/mpeg");
  return null;
}
function oggSeconds(bytes) {
  for (let i = bytes.length - 14; i >= 0; i -= 1) {
    if (bytes[i] === 79 && bytes[i + 1] === 103 && bytes[i + 2] === 103 && bytes[i + 3] === 83) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + i + 6, 8);
      return Math.ceil((view.getUint32(4, true) * 4294967296 + view.getUint32(0, true)) / 48e3);
    }
  }
  return null;
}
async function receiveChatMedia(runtime, input) {
  const refused = (reason) => ({ status: "refused", reason });
  if (!await runtime.allowed(input.identityId))
    return refused("too_fast");
  const maxBytes = input.kind === "image" ? runtime.config.maxImageBytes : runtime.config.maxAudioBytes;
  const fetchOnce = () => downloadWhatsAppMedia(runtime.graph, {
    mediaId: input.graphMediaId,
    maxBytes,
    timeoutMs: runtime.config.downloadTimeoutMs,
    allowMime: (mime) => mime.startsWith(input.kind === "image" ? "image/" : "audio/")
  });
  let file = await fetchOnce();
  if (!file.ok && file.retryable)
    file = await fetchOnce();
  if (!file.ok)
    return refused(file.code === "oversize" ? "too_large" : file.code === "disallowed" ? "wrong_type" : "failed");
  if (file.byteSize > maxBytes)
    return refused("too_large");
  const real = looksExecutable(file.bytes) ? null : sniffChatMedia(file.bytes);
  if (!real || real.kind !== input.kind)
    return refused("wrong_type");
  if (!checksumMatches(await sha256Hex(file.bytes), input.sha256Hint || file.sha256))
    return refused("failed");
  const seconds = real.kind === "voice" ? oggSeconds(file.bytes) : null;
  if (seconds !== null && seconds > input.maxSeconds)
    return refused("too_long");
  const id = crypto.randomUUID();
  const path = `${input.conversationId}/${id}.${EXT[real.mimeType]}`;
  await runtime.put(path, real.kind === "image" ? stripImageMetadata(file.bytes, real.mimeType) : file.bytes, real.mimeType);
  let stored;
  try {
    stored = await runtime.store({
      identityId: input.identityId,
      conversationId: input.conversationId,
      kind: input.kind,
      wamid: input.wamid,
      id,
      path,
      mimeType: real.mimeType,
      caption: input.caption,
      seconds
    });
  } catch (error) {
    await runtime.remove(path);
    throw error;
  }
  if (stored.status !== "stored")
    await runtime.remove(path);
  return stored;
}
function createNullImageInspector() {
  return { inspect: async () => ({ hasQr: null, textFlagged: null }) };
}
async function checkChatMedia(deps, item) {
  let bytes = await deps.load();
  const real = looksExecutable(bytes) ? null : sniffChatMedia(bytes);
  if (!real || real.kind !== item.kind || item.mimeType && item.mimeType !== real.mimeType)
    return { status: "rejected", reason: "wrong_type" };
  if (item.kind === "image") {
    const clean = stripImageMetadata(bytes, real.mimeType);
    if (clean.length !== bytes.length) {
      await deps.save(clean, real.mimeType);
      bytes = clean;
    }
  }
  const safe = await deps.scan(bytes);
  if (safe === null)
    return { status: "not_scanned" };
  if (!safe)
    return { status: "rejected", reason: "unsafe_file" };
  if (item.kind === "image") {
    const found = await deps.inspector.inspect({ bytes, mimeType: real.mimeType, readText: item.readText });
    if (found.redrawn && real.mimeType !== found.redrawn.mimeType)
      return { status: "clean", hasQr: null, textFlagged: found.textFlagged };
    if (found.redrawn) {
      await deps.save(found.redrawn.bytes, found.redrawn.mimeType);
      await deps.savedCopy?.(found.redrawn.bytes.length);
    }
    if (found.thumb)
      await deps.saveThumb?.(found.thumb);
    return { status: "clean", hasQr: found.hasQr, textFlagged: found.textFlagged };
  }
  const known = oggSeconds(bytes);
  if (known !== null && known > item.maxSeconds)
    return { status: "rejected", reason: "too_long", seconds: known };
  const spoken = await deps.transcribe(bytes, real.mimeType);
  const seconds = known ?? (spoken.seconds === null ? null : Math.ceil(spoken.seconds));
  if (seconds !== null && seconds > item.maxSeconds)
    return { status: "rejected", reason: "too_long", seconds };
  return { status: "clean", transcript: spoken.text, seconds };
}

// packages/channels/dist/whatsapp/media/upload.js
async function uploadWhatsAppMedia(options, input) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = `https://graph.facebook.com/${options.graphVersion}/${options.phoneNumberId}/media`;
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", input.mimeType);
  const copy = new Uint8Array(input.bytes.byteLength);
  copy.set(input.bytes);
  form.set("file", new Blob([copy.buffer], { type: input.mimeType }), input.filename);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 2e4);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${options.accessToken}` },
      body: form,
      signal: controller.signal
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.id)
      return { ok: false, error: "media_upload_failed" };
    return { ok: true, mediaId: body.id };
  } catch {
    return { ok: false, error: "media_upload_failed" };
  } finally {
    clearTimeout(timer);
  }
}

// packages/channels/dist/whatsapp/media/transcription.js
var TERMINAL_CODES = /* @__PURE__ */ new Set([
  "too_long",
  "too_short",
  "silence",
  "unsupported_type",
  "unauthorized"
]);
function createStubTranscriptionProvider() {
  return {
    async transcribe() {
      return { text: "", confidence: null, quality: null, skipped: true };
    }
  };
}
var transcriptResponseSchema = external_exports.object({
  version: external_exports.literal(1).optional(),
  text: external_exports.string().max(4e3).default(""),
  quality: external_exports.enum(["ok", "low"]).optional(),
  confidence: external_exports.number().min(0).max(1).nullable().optional(),
  language: external_exports.string().max(32).nullable().optional(),
  duration_seconds: external_exports.number().nonnegative().nullable().optional(),
  provider: external_exports.string().max(32).optional()
}).strict();
var errorResponseSchema = external_exports.object({
  error_code: external_exports.string().min(1).max(64)
}).passthrough();
function qualityFromConfidence(quality, confidence) {
  if (quality)
    return quality;
  if (confidence == null)
    return null;
  return confidence < 0.6 ? "low" : "ok";
}
function createHttpTranscriptionProvider(options) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 2e4;
  return {
    async transcribe(input) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(options.url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            "Content-Type": input.mimeType || "application/octet-stream"
          },
          body: (() => {
            const copy = new ArrayBuffer(input.bytes.byteLength);
            new Uint8Array(copy).set(input.bytes);
            return copy;
          })(),
          signal: controller.signal
        });
        const json = await response.json().catch(() => null);
        if (!response.ok) {
          const parsedError = errorResponseSchema.safeParse(json);
          const errorCode = parsedError.success ? parsedError.data.error_code : "upstream";
          const terminal = TERMINAL_CODES.has(errorCode);
          return {
            text: "",
            confidence: null,
            quality: null,
            skipped: terminal,
            errorCode,
            retryable: !terminal && (response.status >= 500 || response.status === 429 || response.status === 408)
          };
        }
        const parsed = transcriptResponseSchema.safeParse(json);
        if (!parsed.success) {
          return {
            text: "",
            confidence: null,
            quality: null,
            errorCode: "invalid_response",
            retryable: true
          };
        }
        const text3 = parsed.data.text.trim();
        if (!text3) {
          return {
            text: "",
            confidence: null,
            quality: null,
            errorCode: "invalid_response",
            retryable: true
          };
        }
        const confidence = parsed.data.confidence ?? null;
        return {
          text: text3,
          confidence,
          quality: qualityFromConfidence(parsed.data.quality, confidence),
          language: parsed.data.language ?? null,
          durationSeconds: parsed.data.duration_seconds ?? null,
          provider: parsed.data.provider ?? null
        };
      } catch {
        return {
          text: "",
          confidence: null,
          quality: null,
          errorCode: "upstream",
          retryable: true
        };
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

// packages/channels/dist/whatsapp/media/virus-scan.js
function createStubVirusScan() {
  return {
    async scan() {
      return { clean: true, engine: "stub" };
    }
  };
}

// packages/channels/dist/whatsapp/media/thumbnail.js
var TINY_JPEG = Uint8Array.from(atob("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGf/9k="), (char) => char.charCodeAt(0));
function buildImagePreview(strippedBytes, maxBytes) {
  if (strippedBytes.length > 0 && strippedBytes.length <= maxBytes) {
    return { bytes: strippedBytes, degraded: false };
  }
  return { bytes: TINY_JPEG, degraded: true };
}

// packages/channels/dist/whatsapp/media/pipeline.js
function retainUntil(now, days) {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1e3).toISOString();
}
function dayKey(now) {
  return now.toISOString().slice(0, 10);
}
async function rejectRow(runtime, input, now, status, failureCode, kind, mimeType) {
  const id = crypto.randomUUID();
  await runtime.records.insertMedia({
    id,
    messageId: input.messageId,
    threadId: input.threadId,
    requestId: input.requestId,
    direction: "in",
    mediaKind: kind,
    mimeType: mimeType || "application/octet-stream",
    byteSize: 0,
    checksumSha256: "",
    storagePath: null,
    thumbnailPath: null,
    thumbnailDegraded: false,
    graphMediaId: input.graphMediaId,
    status,
    failureCode,
    transcript: null,
    transcriptConfidence: null,
    lowConfidence: false,
    safeLabel: safeLabel(kind),
    retainUntil: retainUntil(now, runtime.config.retentionDays)
  });
  return {
    status: status === "expired" ? "expired" : status === "failed" ? "failed" : "rejected",
    politeBody: politeMediaMessage(failureCode),
    mediaId: id
  };
}
async function ingestInboundMedia(runtime, input) {
  const now = runtime.now?.() ?? /* @__PURE__ */ new Date();
  const hinted = acceptMediaType(input.mimeHint, runtime.config);
  const hintedKind = hinted.ok ? hinted.kind : "document";
  const hintedMime = hinted.ok ? hinted.mimeType : input.mimeHint ?? "";
  const rate = await runtime.records.bumpRate(input.identityId, runtime.config.mediaPerHour);
  if (!rate.allowed) {
    return {
      status: "rate_limited",
      politeBody: politeMediaMessage("rate_limited")
    };
  }
  if (input.mimeHint && !hinted.ok) {
    return rejectRow(runtime, input, now, "rejected", hinted.code, "document", hintedMime);
  }
  const maxBytes = hinted.ok ? hinted.maxBytes : runtime.config.maxDocumentBytes;
  const downloaded = await downloadWhatsAppMedia(runtime.graph, {
    mediaId: input.graphMediaId,
    maxBytes,
    timeoutMs: runtime.config.downloadTimeoutMs,
    allowMime: (mimeType2) => acceptMediaType(mimeType2, runtime.config).ok
  });
  if (!downloaded.ok) {
    const failureCode = downloaded.code === "unavailable" ? "failed" : downloaded.code;
    const status = downloaded.code === "expired" ? "expired" : downloaded.code === "oversize" || downloaded.code === "disallowed" ? "rejected" : "failed";
    return rejectRow(runtime, input, now, status, failureCode, hintedKind, hintedMime);
  }
  const mimeType = downloaded.mimeType || hintedMime;
  const accepted = acceptMediaType(mimeType, runtime.config);
  if (!accepted.ok) {
    return rejectRow(runtime, input, now, "rejected", accepted.code, hintedKind, mimeType);
  }
  if (downloaded.byteSize > accepted.maxBytes) {
    return rejectRow(runtime, input, now, "rejected", "oversize", accepted.kind, accepted.mimeType);
  }
  if (looksExecutable(downloaded.bytes)) {
    return rejectRow(runtime, input, now, "rejected", "executable", accepted.kind, accepted.mimeType);
  }
  const scan = await runtime.virusScan.scan({
    bytes: downloaded.bytes,
    mimeType: accepted.mimeType
  });
  if (!scan.clean) {
    return rejectRow(runtime, input, now, "rejected", "executable", accepted.kind, accepted.mimeType);
  }
  const checksum = await sha256Hex(downloaded.bytes);
  const expected = input.sha256Hint || downloaded.sha256;
  if (!checksumMatches(checksum, expected)) {
    return rejectRow(runtime, input, now, "rejected", "checksum_mismatch", accepted.kind, accepted.mimeType);
  }
  const stripped = accepted.kind === "image" ? stripImageMetadata(downloaded.bytes, accepted.mimeType) : downloaded.bytes;
  const storagePath = inboundStoragePath(input.threadId, input.messageId, "original");
  await runtime.blobs.put(storagePath, stripped, accepted.mimeType);
  let thumbnailPath = null;
  let thumbnailDegraded = false;
  if (accepted.kind === "image") {
    const preview = buildImagePreview(stripped, runtime.config.thumbMaxBytes);
    thumbnailPath = inboundStoragePath(input.threadId, input.messageId, "thumb");
    thumbnailDegraded = preview.degraded;
    await runtime.blobs.put(thumbnailPath, preview.bytes, "image/jpeg");
  }
  let transcript = null;
  let confidence = null;
  let lowConfidence = false;
  let transcriptError = null;
  if (accepted.kind === "audio") {
    const spoken = await maybeTranscribe(runtime, input, stripped, accepted.mimeType, now);
    if (spoken.politeBody && spoken.blocked) {
      transcript = null;
    } else if (spoken.text) {
      transcript = spoken.text;
      confidence = spoken.confidence;
      lowConfidence = spoken.quality === "low" || spoken.confidence != null && spoken.confidence < runtime.config.lowConfidenceBelow;
    } else if (spoken.errorCode) {
      transcriptError = spoken.errorCode;
    }
  }
  const id = crypto.randomUUID();
  await runtime.records.insertMedia({
    id,
    messageId: input.messageId,
    threadId: input.threadId,
    requestId: input.requestId,
    direction: "in",
    mediaKind: accepted.kind,
    mimeType: accepted.mimeType,
    byteSize: stripped.byteLength,
    checksumSha256: checksum,
    storagePath,
    thumbnailPath,
    thumbnailDegraded,
    graphMediaId: input.graphMediaId,
    status: "stored",
    failureCode: transcriptError,
    transcript,
    transcriptConfidence: confidence,
    lowConfidence,
    safeLabel: safeLabel(accepted.kind),
    retainUntil: retainUntil(now, runtime.config.retentionDays)
  });
  if (accepted.kind === "image" && input.requestId && runtime.records.linkPhoto) {
    await runtime.records.linkPhoto(id, input.threadId, input.requestId, runtime.config.maxPhotosPerRequest);
  }
  return {
    status: "stored",
    transcript: transcript ?? void 0,
    lowConfidence,
    politeBody: lowConfidence ? politeMediaMessage("low_confidence") : void 0,
    mediaId: id
  };
}
async function transcribeChatVoice(runtime, input) {
  const spoken = await maybeTranscribe(runtime, { identityId: input.identityId, userId: input.userId, graphMediaId: input.mediaKey, planState: null, pilotOverride: false }, input.bytes, input.mimeType, /* @__PURE__ */ new Date());
  return { text: spoken.text || null, seconds: spoken.seconds ?? null };
}
async function maybeTranscribe(runtime, input, bytes, mimeType, now) {
  const cached = await runtime.records.findTranscript?.(input.graphMediaId);
  if (cached && (cached.transcript || cached.errorCode)) {
    return {
      text: cached.transcript ?? "",
      confidence: null,
      quality: cached.quality,
      blocked: false,
      seconds: cached.durationSeconds,
      errorCode: cached.errorCode
    };
  }
  const day = dayKey(now);
  const used = await runtime.records.countSttToday(input.identityId, day);
  if (used >= runtime.config.dailySttCap) {
    return { text: "", confidence: null, quality: null, blocked: true };
  }
  if (input.userId && input.planState && !input.pilotOverride) {
    const decision = checkEntitlement(input.planState, "ai_suggestion", { now });
    if (decision.outcome === "block") {
      return { text: "", confidence: null, quality: null, blocked: true };
    }
  }
  const result = await runtime.transcription.transcribe({ bytes, mimeType });
  if (result.retryable) {
    throw new Error("stt_retry");
  }
  if (result.skipped || !result.text.trim()) {
    const errorCode = result.errorCode ?? null;
    if (errorCode && runtime.records.saveTranscript) {
      await runtime.records.saveTranscript({
        mediaKey: input.graphMediaId,
        transcript: null,
        quality: null,
        language: result.language ?? null,
        durationSeconds: result.durationSeconds ?? null,
        provider: result.provider ?? null,
        errorCode
      });
    }
    return { text: "", confidence: null, quality: null, blocked: false, errorCode };
  }
  const units = 1;
  const durationSeconds = result.durationSeconds ?? null;
  const provider = result.provider ?? null;
  if (runtime.records.saveTranscript) {
    await runtime.records.saveTranscript({
      mediaKey: input.graphMediaId,
      transcript: result.text.trim(),
      quality: result.quality ?? null,
      language: result.language ?? null,
      durationSeconds,
      provider,
      errorCode: null
    });
  }
  await runtime.records.recordStt({
    subjectKey: input.identityId,
    day,
    userId: input.userId,
    units,
    costMinor: estimateCost({ type: "stt", units }),
    durationSeconds,
    provider
  });
  return {
    text: result.text.trim(),
    confidence: result.confidence,
    quality: result.quality ?? null,
    blocked: false,
    seconds: durationSeconds
  };
}

// packages/channels/dist/whatsapp/booking-wa.js
var BOOKING_BUTTON_PREFIX = "bk1.";
var BOOKING_BUTTON_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
var encoder2 = new TextEncoder();
function b64url(bytes) {
  let bin = "";
  for (const b of bytes)
    bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(text3) {
  const padded = text3.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text3.length + 3) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function hmac(secret, message) {
  const key = await crypto.subtle.importKey("raw", encoder2.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder2.encode(message)));
}
function dashed(hex) {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function isBookingButtonId(id) {
  return typeof id === "string" && id.startsWith(BOOKING_BUTTON_PREFIX);
}
async function verifyBookingButton(secret, userId, token, nowMs = Date.now()) {
  if (!isBookingButtonId(token))
    return { ok: false, reason: "not_booking_button" };
  const body = token.slice(BOOKING_BUTTON_PREFIX.length);
  const dot = body.lastIndexOf(".");
  if (dot < 0)
    return { ok: false, reason: "malformed" };
  const payload = body.slice(0, dot);
  const sig = body.slice(dot + 1);
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (typeof parsed.b !== "string" || !/^[0-9a-f]{32}$/.test(parsed.b) || typeof parsed.a !== "string" || !/^[a-z_]{3,40}$/.test(parsed.a) || typeof parsed.v !== "number" || !Number.isInteger(parsed.v) || typeof parsed.e !== "number") {
    return { ok: false, reason: "malformed" };
  }
  const expected = b64url((await hmac(secret, `${payload}|${userId}`)).slice(0, 16));
  if (expected.length !== sig.length || !timingSafeEqual(expected, sig)) {
    return { ok: false, reason: "bad_signature" };
  }
  if (parsed.e * 1e3 < nowMs)
    return { ok: false, reason: "expired" };
  return {
    ok: true,
    claims: { bookingId: dashed(parsed.b), action: parsed.a, stateVersion: parsed.v, expiresAtMs: parsed.e * 1e3 }
  };
}
function timingSafeEqual(a, b) {
  let diff = 0;
  for (let i = 0; i < a.length; i += 1)
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function bookingButtonHash(token) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder2.encode(token)));
  return b64url(digest);
}
function paymentCheckoutUrl(siteUrl, paymentId) {
  return `${siteUrl.replace(/\/$/, "")}/checkout/?id=${encodeURIComponent(paymentId)}`;
}
function staleReplyBody(latestUrl) {
  return `This offer has changed. See the latest here: ${latestUrl}`;
}
function bookingLatestUrl(siteUrl, page) {
  const path = page && /^\/(app|vendor)\/[a-z/]+\?id=[0-9a-f-]{36}$/.test(page) ? page : "/app/requests/";
  return `${siteUrl.replace(/\/$/, "")}${path}`;
}
function amountMinorFrom(text3) {
  return readMoney(text3).amountMinor;
}
function flag(text3, topicRe) {
  const topic = { source: `(?:${topicRe.source})` };
  const t = text3.toLowerCase();
  const re = new RegExp(`(?:no|not|without|excluding|exclude|plus|extra)\\s+(?:\\w+\\s+){0,2}${topic.source}|${topic.source}\\s+(?:not\\s+included|excluded|extra)|${topic.source}\\s+(?:is\\s+|are\\s+)?not\\b(?!\\s+only)`);
  if (re.test(t))
    return false;
  const inc = new RegExp(`(?:include[sd]?|with|inclusive of|incl\\.?)\\s+(?:\\w+\\s+){0,2}${topic.source}|${topic.source}\\s+(?:is\\s+|are\\s+)?included`);
  if (inc.test(t))
    return true;
  return null;
}
function parseBookingInput(kind, text3) {
  const trimmed = text3.trim();
  if (kind === "visit_code") {
    const digits2 = trimmed.replace(/(?<=\d)[\s-]+(?=\d)/g, "").match(/\d+/g) ?? [];
    return digits2.length === 1 && digits2[0].length === 4 ? { ok: true, code: digits2[0], includesMaterials: null, includesTransport: null, conditions: "", confidence: "high" } : { ok: false, reason: "no_code" };
  }
  if (kind === "issue") {
    return trimmed.length >= 5 ? { ok: true, includesMaterials: null, includesTransport: null, conditions: trimmed.slice(0, 500), confidence: "high" } : { ok: false, reason: "too_short" };
  }
  const amountMinor = amountMinorFrom(trimmed);
  if (amountMinor == null)
    return { ok: false, reason: "no_amount" };
  if (kind === "counter_amount") {
    return { ok: true, amountMinor, includesMaterials: null, includesTransport: null, conditions: "", confidence: "high" };
  }
  if (kind === "extra_work") {
    const reason = replaceAmounts(trimmed, "").replace(/^[\s,.:;-]+/, "").trim();
    return reason.length >= 5 ? { ok: true, amountMinor, includesMaterials: null, includesTransport: null, conditions: reason.slice(0, 500), confidence: "high" } : { ok: true, amountMinor, includesMaterials: null, includesTransport: null, conditions: "", confidence: "low", question: "What is the extra work for? Reply with a short reason." };
  }
  const materials = flag(trimmed, /materials?|parts/);
  const transport = flag(trimmed, /transport|logistics|delivery/);
  const conditions = replaceAmounts(trimmed, "").replace(/^[\s,.:;-]+/, "").trim().slice(0, 500);
  if (materials == null) {
    return { ok: true, amountMinor, includesMaterials: null, includesTransport: transport, conditions, confidence: "low", question: "Does that price include materials? Reply yes or no." };
  }
  if (transport == null) {
    return { ok: true, amountMinor, includesMaterials: materials, includesTransport: null, conditions, confidence: "low", question: "Does that price include transport? Reply yes or no." };
  }
  return { ok: true, amountMinor, includesMaterials: materials, includesTransport: transport, conditions, confidence: "high" };
}
function yesNo(text3) {
  const t = text3.trim().toLowerCase();
  if (/^(y|yes|yeah|yep|included|e dey|dey included|sure)\b/.test(t))
    return true;
  if (/^(n|no|nope|not included|e no dey|excluded)\b/.test(t))
    return false;
  return null;
}
var BOOKING_PROMPT = {
  price: "Reply with the price, and say if materials and transport are included. A voice note is fine. Example: \u20A645,000, materials included, transport not.",
  counter_amount: "Reply with the amount you can pay for this job, for example \u20A638,000.",
  extra_work: "Reply with the extra amount and the reason, for example \u20A68,000 for a new pipe fitting.",
  issue: "Tell us briefly what is wrong with the job.",
  visit_code: "Reply with the buyer's 4-digit arrival code."
};

// packages/channels/dist/push-types.js
var notificationEventTypeSchema2 = external_exports.enum([
  "quotes_ready",
  "vendor_replied",
  "booking_confirmed",
  "payment_issue",
  "reminder",
  "tip"
]);
var notificationChannelSchema2 = external_exports.enum(["in_app", "push", "email", "whatsapp", "sms"]);

// packages/channels/dist/types.js
var senderRoleSchema = external_exports.enum(["buyer", "vendor", "agent", "system", "admin"]);
var messageChannelSchema = external_exports.enum(["app", "whatsapp", "web_link"]);
var outboundMessageSchema = external_exports.object({
  id: external_exports.string().min(1),
  threadId: external_exports.string().min(1),
  requestId: external_exports.string().min(1).optional(),
  senderRole: senderRoleSchema,
  body: external_exports.string(),
  media: external_exports.array(external_exports.object({
    kind: external_exports.enum(["image"]),
    mime: external_exports.enum(["image/jpeg", "image/png", "image/webp"]),
    url: external_exports.string().min(1),
    bytes: external_exports.number().int().positive()
  })).max(5).optional(),
  filtered: external_exports.boolean().default(false)
});

// packages/whatsapp-inbound/src/first-contact.ts
var DEFAULT_FIRST_CONTACT_TEXTS = {
  welcome_body: "Welcome to AskAlert. I am AskAlert's AI assistant. Tell me what you need and I will find trusted vendors and gather quotes for you.",
  welcome_footer: "Terms: {{site_url}}/terms \u2022 Privacy: {{site_url}}/privacy",
  returning_menu_body: "Welcome back to AskAlert. How can I help today?",
  link_out_body: "You have used your free WhatsApp request allowance. Sign in on AskAlert or start the Starter plan to continue on WhatsApp: {{site_url}}/app",
  claim_offer_body: "Create your AskAlert account to track quotes and keep your number verified: {{claim_url}}",
  vendor_intro_body: "Great! Let us get your vendor draft started. Which service category fits your business best?",
  vendor_complete_body: "Your vendor draft is saved. Finish your documents and face check on the web (approval is reviewed by our team): {{claim_url}}",
  status_empty_body: "You have no open requests right now. Tap New request or tell me what you need.",
  unrelated_fallback_body: "I help match you with trusted local vendors in Lagos. Tap a button below or tell me what service you need."
};
var DEFAULT_FIRST_CONTACT_CONFIG = {
  newUserFreeRequests: 1,
  includeEarnCredits: false,
  texts: DEFAULT_FIRST_CONTACT_TEXTS
};
function interpolateTemplate(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key) => vars[key] ?? "");
}
function detectStatusIntent(text3) {
  if (!text3) return false;
  const normalized = text3.trim().toLowerCase().replace(/\s+/g, " ");
  return normalized === "status" || normalized === "my requests" || normalized === "my request" || normalized === "check status" || normalized === "track" || normalized === "track request" || normalized === "open requests";
}
function isSimpleGreeting(text3) {
  if (!text3) return false;
  const normalized = text3.trim().toLowerCase().replace(/[!.,?]+$/g, "").replace(/\s+/g, " ");
  return normalized === "hi" || normalized === "hello" || normalized === "hey" || normalized === "hola" || normalized === "good morning" || normalized === "good afternoon" || normalized === "good evening" || normalized === "how far" || normalized === "start";
}
var FIRST_CONTACT_BUTTONS = {
  MAKE_REQUEST: "fc:make_request",
  VENDOR: "fc:vendor",
  HUMAN: "fc:human",
  MY_REQUESTS: "fc:my_requests",
  ACCOUNT: "fc:account"
};
function buildWelcomeOutbound(config, siteUrl) {
  const cleanSite = siteUrl.replace(/\/$/, "");
  const body = interpolateTemplate(config.texts.welcome_body, { site_url: cleanSite });
  const footer = interpolateTemplate(config.texts.welcome_footer, { site_url: cleanSite });
  return {
    channel: "whatsapp",
    kind: "list",
    body: `${body}

${footer}`,
    buttonLabel: "Choose",
    rows: [
      { id: FIRST_CONTACT_BUTTONS.MAKE_REQUEST, title: "Make a request" },
      { id: FIRST_CONTACT_BUTTONS.ACCOUNT, title: "Create my account" },
      { id: FIRST_CONTACT_BUTTONS.VENDOR, title: "I am a vendor" },
      { id: FIRST_CONTACT_BUTTONS.HUMAN, title: "Talk to a person" }
    ],
    page: 0,
    hasMore: false
  };
}
function buildReturningMenuOutbound(config, siteUrl) {
  const cleanSite = siteUrl.replace(/\/$/, "");
  const baseBody = interpolateTemplate(config.texts.returning_menu_body, {
    site_url: cleanSite
  });
  const body = config.includeEarnCredits ? `${baseBody}

Earn credits by inviting friends: ${cleanSite}/app/credits/` : baseBody;
  return {
    channel: "whatsapp",
    kind: "buttons",
    body,
    buttons: [
      { id: FIRST_CONTACT_BUTTONS.MAKE_REQUEST, title: "New request" },
      { id: FIRST_CONTACT_BUTTONS.MY_REQUESTS, title: "My requests" },
      { id: FIRST_CONTACT_BUTTONS.HUMAN, title: "Talk to a person" }
    ]
  };
}
function plainRequestStatus(status) {
  switch (status) {
    case "draft":
      return "Draft";
    case "waiting_for_account":
      return "Saved, waiting for your account (not sent to vendors)";
    case "needs_clarification":
      return "One detail needed";
    case "searching":
    case "open":
      return "Finding vendors";
    case "quoted":
    case "offers_ready":
      return "Quotes ready";
    case "booked":
    case "scheduled":
      return "Booked";
    case "in_progress":
      return "In progress";
    default:
      return status.replace(/_/g, " ");
  }
}
function formatOpenRequestsStatus(requests, siteUrl, config) {
  const cleanSite = siteUrl.replace(/\/$/, "");
  if (requests.length === 0) {
    return interpolateTemplate(config.texts.status_empty_body, { site_url: cleanSite });
  }
  const lines = requests.slice(0, 5).map(
    (r) => `\u2022 ${r.requestRef} (${r.categorySlug.replace(/-/g, " ")}): ${plainRequestStatus(r.status)}`
  );
  return [
    "Your open AskAlert requests:",
    ...lines,
    "",
    `View and manage all requests: ${cleanSite}/app/requests/`
  ].join("\n");
}
var VENDOR_CATEGORIES = [
  { id: "vi:cat:plumbing", slug: "plumbing", title: "Plumbing & Electrical" },
  { id: "vi:cat:cleaning", slug: "cleaning", title: "Cleaning & Home" },
  { id: "vi:cat:other", slug: "general-services", title: "Other services" }
];
var VENDOR_STATES = [
  { id: "vi:state:lagos", slug: "lagos", title: "Lagos" },
  { id: "vi:state:abuja", slug: "abuja", title: "Abuja (FCT)" },
  { id: "vi:state:rivers", slug: "rivers", title: "Rivers (PH)" }
];
var LAGOS_AREAS = [
  { id: "vi:area:lekki", slug: "lekki", title: "Lekki / Ajah" },
  { id: "vi:area:vi-ikoyi", slug: "victoria-island", title: "VI / Ikoyi" },
  { id: "vi:area:mainland", slug: "ikeja", title: "Ikeja / Mainland" }
];
var VENDOR_AREAS_BY_STATE = {
  lagos: LAGOS_AREAS,
  abuja: [
    { id: "vi:area:wuse", slug: "wuse", title: "Wuse / Maitama" },
    { id: "vi:area:gwarinpa", slug: "gwarinpa", title: "Gwarinpa / Lugbe" },
    { id: "vi:area:garki", slug: "garki", title: "Garki / Asokoro" }
  ],
  rivers: [
    { id: "vi:area:gra", slug: "new-gra", title: "New GRA" },
    { id: "vi:area:trans-amadi", slug: "trans-amadi", title: "Trans Amadi" },
    { id: "vi:area:rumuokoro", slug: "rumuokoro", title: "Rumuokoro / Other" }
  ]
};
function startVendorIntake(config) {
  return {
    draft: {
      categorySlug: null,
      stateSlug: null,
      areaSlug: null,
      businessName: null,
      step: "category"
    },
    outbound: {
      channel: "whatsapp",
      kind: "buttons",
      body: config.texts.vendor_intro_body,
      buttons: VENDOR_CATEGORIES.map((c) => ({ id: c.id, title: c.title }))
    }
  };
}
function advanceVendorIntake(current, input) {
  const replyId = input.replyId?.trim() ?? "";
  const text3 = input.text?.trim() ?? "";
  if (current.step === "category") {
    const matched = VENDOR_CATEGORIES.find(
      (c) => c.id === replyId || c.slug === text3.toLowerCase() || c.title.toLowerCase() === text3.toLowerCase()
    );
    const categorySlug = matched?.slug ?? (text3.length >= 2 ? text3.toLowerCase().replace(/\s+/g, "-") : null);
    if (!categorySlug) {
      return {
        draft: current,
        completed: false,
        outbound: {
          channel: "whatsapp",
          kind: "buttons",
          body: "Please tap a category or type the service you offer.",
          buttons: VENDOR_CATEGORIES.map((c) => ({ id: c.id, title: c.title }))
        }
      };
    }
    return {
      draft: { ...current, categorySlug, step: "state" },
      completed: false,
      outbound: {
        channel: "whatsapp",
        kind: "buttons",
        body: "Which state do you serve?",
        buttons: VENDOR_STATES.map((s) => ({ id: s.id, title: s.title }))
      }
    };
  }
  if (current.step === "state") {
    const matched = VENDOR_STATES.find(
      (s) => s.id === replyId || s.slug === text3.toLowerCase() || s.title.toLowerCase().includes(text3.toLowerCase())
    );
    const stateSlug = matched?.slug ?? "lagos";
    const areas = VENDOR_AREAS_BY_STATE[stateSlug] ?? LAGOS_AREAS;
    return {
      draft: { ...current, stateSlug, step: "area" },
      completed: false,
      outbound: {
        channel: "whatsapp",
        kind: "buttons",
        body: "Which main area do you cover?",
        buttons: areas.map((a) => ({ id: a.id, title: a.title }))
      }
    };
  }
  if (current.step === "area") {
    const areas = VENDOR_AREAS_BY_STATE[current.stateSlug ?? "lagos"] ?? LAGOS_AREAS;
    const matched = areas.find(
      (a) => a.id === replyId || a.slug === text3.toLowerCase() || a.title.toLowerCase() === text3.toLowerCase()
    );
    const areaSlug = matched?.slug ?? (text3.length >= 2 ? text3.toLowerCase().replace(/\s+/g, "-") : "lekki");
    return {
      draft: { ...current, areaSlug, step: "business_name" },
      completed: false,
      outbound: {
        channel: "whatsapp",
        kind: "text",
        body: "What is your business name (or your full name if you work solo)?"
      }
    };
  }
  if (current.step === "business_name") {
    if (text3.length < 2) {
      return {
        draft: current,
        completed: false,
        outbound: {
          channel: "whatsapp",
          kind: "text",
          body: "Please reply with your business name (at least 2 characters)."
        }
      };
    }
    return {
      draft: {
        ...current,
        businessName: text3.slice(0, 120),
        step: "completed"
      },
      completed: true
    };
  }
  return { draft: current, completed: true };
}

// packages/whatsapp-inbound/src/bank-inbound.ts
var BANK_PENDING_KIND = "bank_input";
var MAX_TRIES = 3;
var text = (body) => ({ kind: "text", body });
var POPULAR_BANKS = [
  { key: "access", title: "Access Bank" },
  { key: "gtbank", title: "GTBank" },
  { key: "zenith", title: "Zenith Bank" },
  { key: "uba", title: "UBA" },
  { key: "firstbank", title: "First Bank" },
  { key: "opay", title: "OPay" },
  { key: "moniepoint", title: "Moniepoint" },
  { key: "kuda", title: "Kuda" },
  { key: "palmpay", title: "PalmPay" }
];
var bankList = () => ({
  kind: "list",
  body: "Which bank is your account with? Tap Choose bank. If yours is not there, pick Other bank.",
  buttonLabel: "Choose bank",
  rows: [...POPULAR_BANKS.map((b) => ({ id: `bank:pick:${b.key}`, title: b.title })), { id: "bank:pick:other", title: "Other bank" }]
});
var START = /^\s*(?:i\s+(?:want|need)\s+to\s+)?(?:add|change|update|set(?:\s*up)?|new)\s+(?:my\s+|a\s+|the\s+)?(?:payout\s+|bank\s+)?(?:bank|account)(?:\s+(?:account|details|number))?\s*\.?\s*$|^\s*bank\s+(?:account|details)\s*$/i;
function wantsToAddBank(input) {
  return START.test(input);
}
function parseBankMessage(input) {
  const digits2 = input.match(/(?<!\d)\d{10}(?!\d)/g);
  if (!digits2 || digits2.length !== 1) return null;
  const accountNumber = digits2[0];
  const bankText = input.replace(accountNumber, " ").replace(/[^\p{L}\p{N}\s&.'-]/gu, " ").replace(/\s+/g, " ").trim();
  return bankText.length >= 2 ? { bankText, accountNumber } : null;
}
function redactAccountNumbers(input) {
  const out = input.replace(/(?<!\d)\d{10}(?!\d)/g, "[account number]");
  return { text: out, redacted: out !== input };
}
var PROMPT = "Send your bank name and your 10-digit account number in one message, for example: GTBank 0123456789. We use the number once to check the name and do not keep it.";
function failureReply(result) {
  switch (result.status) {
    case "not_a_vendor":
      return "This is for vendor accounts. Open the AskAlert app to set up your vendor profile first.";
    case "identity_not_verified":
      return "We need to finish verifying your identity before you can add a payout account. Open the app to continue.";
    case "bank_not_found":
      return "We could not find that bank. Send the bank name again with the 10-digit account number.";
    case "several_banks":
      return `That matches more than one bank: ${result.names.slice(0, 4).join(", ")}. Send the full bank name with the account number.`;
    case "account_not_found":
      return "We could not find an account with those details. Check the bank and the number and send them again.";
    case "too_many_checks":
      return "You have tried a few times just now. Please wait an hour or add the account in the app.";
    default:
      return "Something went wrong on our side. Please try again in a moment or add the account in the app.";
  }
}
async function handleBankText(deps, input) {
  const pending = await deps.getPending(input.identityId);
  const waiting = pending?.kind === BANK_PENDING_KIND;
  if (!waiting) {
    if (!wantsToAddBank(input.text)) return null;
    if (!await deps.isVendor(input.userId)) return [text(failureReply({ status: "not_a_vendor" }))];
    await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries: 0 });
    return [bankList()];
  }
  const tries = Number(pending.payload.tries ?? 0) + 1;
  const finishCheck = typeof pending.payload.finishCheck === "string" ? pending.payload.finishCheck : "";
  if (finishCheck) {
    const num = /^\s*(\d{10})\s*$/.exec(input.text);
    if (!num) {
      if (tries >= MAX_TRIES) {
        await deps.clearPending(input.identityId);
        return [text("We could not read that. You can finish in the app instead.")];
      }
      await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries, finishCheck });
      return [text("Send just the 10-digit account number.")];
    }
    await deps.clearPending(input.identityId);
    const done = await deps.finish({ userId: input.userId, checkId: finishCheck, accountNumber: num[1] }).catch(() => ({ status: "error" }));
    switch (done.status) {
      case "confirmed":
        return [text(confirmedText(done.changed))];
      case "number_changed":
      case "account_changed":
        return [text('That is not the account that was approved. Tap the approval message again and send the approved account, or send "add bank" to start again.')];
      case "identity_not_verified":
        return [text("We need to finish verifying your identity first. Open the app to continue.")];
      case "payout_locked":
        return [text("Your password was reset by WhatsApp recently, so the payout account cannot be changed yet. Try again in a few days.")];
      case "check_not_usable":
        return [text('That approval has expired. Send "add bank" to start again.')];
      default:
        return [text("Something went wrong on our side. Please try again in a moment.")];
    }
  }
  const chosen = typeof pending.payload.bankText === "string" ? pending.payload.bankText : "";
  const onlyNumber = /^\s*(\d{10})\s*$/.exec(input.text);
  const parsed = chosen && onlyNumber ? { bankText: chosen, accountNumber: onlyNumber[1] } : parseBankMessage(input.text);
  if (!parsed) {
    if (tries >= MAX_TRIES) {
      await deps.clearPending(input.identityId);
      return [text('We could not read that. You can add the account in the app instead, or send "add bank" to try again.')];
    }
    await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries, ...chosen ? { bankText: chosen } : {} });
    return [text(chosen ? `Send just your 10-digit account number for ${chosen}.` : PROMPT)];
  }
  const result = await deps.resolve({ userId: input.userId, bankText: parsed.bankText, accountNumber: parsed.accountNumber }).catch(() => ({ status: "error" }));
  if (result.status !== "ok") {
    if (result.status === "bank_not_found" || result.status === "several_banks" || result.status === "account_not_found") {
      if (tries >= MAX_TRIES) {
        await deps.clearPending(input.identityId);
        return [text(`${failureReply(result)} You can also add the account in the app.`)];
      }
      await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries, ...chosen && result.status === "account_not_found" ? { bankText: chosen } : {} });
    } else {
      await deps.clearPending(input.identityId);
    }
    return [text(failureReply(result))];
  }
  await deps.clearPending(input.identityId);
  const review = result.match === "review";
  const question = `Is this your account: ${result.accountName}? ${result.bankName}, ending ${result.last4}.`;
  const note = review ? "\n\nThis name is not the same as your verified name. If you say yes, an admin will check it before it is used." : "";
  return [
    {
      kind: "buttons",
      body: `${question}${note}`,
      buttons: [
        { id: `bank:yes:${result.checkId}`, title: review ? "Send for review" : "Yes, it is mine" },
        { id: `bank:no:${result.checkId}`, title: "No" }
      ]
    }
  ];
}
var PICK = /^bank:pick:([a-z]+)$/;
var confirmedText = (changed) => changed ? "Saved. Because you changed your account, payouts are paused for a short time to keep your money safe. We will tell you when they start again." : "Saved. Your payout account is ready.";
var FINISH = /^bank:finish:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
var BUTTON = /^bank:(yes|no):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
async function handleBankButton(deps, input) {
  const pick = PICK.exec(input.replyId);
  if (pick) {
    if (!await deps.isVendor(input.userId)) return [text(failureReply({ status: "not_a_vendor" }))];
    if (pick[1] === "other") {
      await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries: 0 });
      return [text(PROMPT)];
    }
    const bank = POPULAR_BANKS.find((b) => b.key === pick[1]);
    if (!bank) return [bankList()];
    await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries: 0, bankText: bank.title });
    return [text(`Now send your 10-digit account number for ${bank.title}. We use it once to check the name and do not keep it.`)];
  }
  const fin = FINISH.exec(input.replyId);
  if (fin) {
    const info = await deps.describeApproved({ userId: input.userId, checkId: fin[1] }).catch(() => null);
    if (!info) return [text('That approval has expired. Send "add bank" to start again.')];
    await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries: 0, finishCheck: fin[1] });
    return [text(`Send the 10-digit number of your ${info.bankName} account ending ${info.last4} to finish. We use it once and do not keep it.`)];
  }
  const m = BUTTON.exec(input.replyId);
  if (!m) return null;
  const result = await deps.answer({ userId: input.userId, checkId: m[2], yes: m[1] === "yes" });
  switch (result.status) {
    case "confirmed":
      return [text(confirmedText(result.changed))];
    case "pending_review":
      return [text("Thanks. An admin will check the name and we will tell you the result.")];
    case "discarded":
      return [text('No problem. Nothing was saved. Send "add bank" to try again.')];
    case "identity_not_verified":
      return [text("We need to finish verifying your identity first. Open the app to continue.")];
    case "expired":
    case "not_found":
      return [text('That check has expired. Send "add bank" to start again.')];
    default:
      return [text("Something went wrong on our side. Please try again in a moment.")];
  }
}

// packages/whatsapp-inbound/src/booking-inbound.ts
var BOOKING_PENDING_KIND = "booking_input";
var PENDING_TTL_MS = 30 * 60 * 1e3;
var MAX_TRIES2 = 3;
var QUOTE_TTL_MS = 10 * 60 * 1e3;
var QUOTE_MAX_TRIES = 2;
var text2 = (body) => ({ kind: "text", body });
var leadUrl = (deps, leadId) => `${deps.siteUrl.replace(/\/$/, "")}${webLinks.vendor.lead(leadId)}`;
async function outcomeReplies(result, deps) {
  const latest = bookingLatestUrl(deps.siteUrl, result.page);
  switch (result.status) {
    case "ok":
      return [text2("Done. We have told the other side.")];
    case "payment": {
      const url = paymentCheckoutUrl(deps.siteUrl, result.payment.payment_id);
      const fees = await deps.fees?.(result.payment.payment_id) ?? null;
      const feeLine = fees ? `
With the payment processing fee, the total is ${money(fees.localTotalMinor)} for a local payment${fees.internationalTotalMinor === null ? "" : ` or ${money(fees.internationalTotalMinor)} with an international card`}.${fees.refundLine ? ` ${fees.refundLine}` : ""}` : "";
      return [
        {
          kind: "cta_url",
          body: `Pay ${money(result.payment.amount_minor)}${result.payment.label ? ` for ${result.payment.label.toLowerCase()}` : ""}. This link is for this payment only and stops working once it is paid or replaced.${feeLine}
The refund rules are on that page, above the Pay button. Terms: ${deps.siteUrl.replace(/\/$/, "")}/terms/`,
          displayText: "Pay now",
          url
        }
      ];
    }
    case "duplicate":
    case "stale":
      return [text2(staleReplyBody(latest))];
    case "app_only":
      return [text2(`Please do this in the app: ${latest}`)];
    case "needs_input":
      return [text2(BOOKING_PROMPT[result.prompt])];
    case "checked_in":
      return [text2("You are checked in and the code matched. Tap Mark visit done in the next message when you finish.")];
    case "wrong_code":
      return [text2(`That code does not match. ${result.tries_left} tr${result.tries_left === 1 ? "y" : "ies"} left. Ask the buyer and send it again.`)];
    case "code_locked":
      return [text2(`Too many wrong codes. Message the buyer in the app: ${latest}`)];
    case "too_early":
      return [text2("Check-in is not open yet. Tap the button again when you arrive, close to the visit time.")];
    case "error":
      if (result.code === "visit_photo_required") {
        return [text2(`Send your visit photo first. Take it on the booking: ${latest}`)];
      }
      return [text2(`That did not go through. You can try again in the app: ${latest}`)];
    default:
      return [text2(`That did not go through. You can try again in the app: ${latest}`)];
  }
}
async function handleBookingButton(deps, input) {
  if (!isBookingButtonId(input.replyId)) return null;
  const now = deps.nowMs?.() ?? Date.now();
  const verified = await verifyBookingButton(deps.secret, input.userId, input.replyId, now);
  if (!verified.ok) {
    return [text2(staleReplyBody(bookingLatestUrl(deps.siteUrl)))];
  }
  const { claims } = verified;
  const tokenHash = await bookingButtonHash(input.replyId);
  const result = await deps.apply({
    userId: input.userId,
    bookingId: claims.bookingId,
    action: claims.action,
    stateVersion: claims.stateVersion,
    tokenHash
  });
  if (result.status === "needs_input") {
    const pending = {
      bookingId: claims.bookingId,
      action: claims.action,
      stateVersion: claims.stateVersion,
      tokenHash,
      page: result.page,
      prompt: result.prompt,
      expiresAtMs: now + PENDING_TTL_MS
    };
    await deps.setPending(input.identityId, BOOKING_PENDING_KIND, { ...pending, tries: 0 });
  }
  return outcomeReplies(result, deps);
}
async function handleBookingText(deps, input) {
  const row = await deps.getPending(input.identityId);
  if (!row || row.kind !== BOOKING_PENDING_KIND) return null;
  const now = deps.nowMs?.() ?? Date.now();
  const p = row.payload;
  if (!p.bookingId || !p.action || typeof p.expiresAtMs !== "number" || p.expiresAtMs < now) {
    await deps.clearPending(input.identityId);
    return null;
  }
  const tries = (p.tries ?? 0) + 1;
  if (p.partial) {
    const answer = yesNo(input.text);
    if (answer == null) {
      return retry(deps, input.identityId, p, tries, "Please reply yes or no.");
    }
    const partial = { ...p.partial };
    if (partial.ask === "materials") partial.includesMaterials = answer;
    else partial.includesTransport = answer;
    if (partial.includesMaterials == null) partial.ask = "materials";
    else if (partial.includesTransport == null) partial.ask = "transport";
    if (partial.includesMaterials == null || partial.includesTransport == null) {
      await deps.setPending(input.identityId, BOOKING_PENDING_KIND, { ...p, partial, tries });
      return [text2(partial.ask === "materials" ? "Does that price include materials? Reply yes or no." : "Does that price include transport? Reply yes or no.")];
    }
    return finish(deps, input, p, {
      amount_minor: partial.amountMinor,
      includes_materials: partial.includesMaterials,
      includes_transport: partial.includesTransport,
      text: partial.conditions
    });
  }
  const parsed = parseBookingInput(p.prompt, input.text);
  if (!parsed.ok) {
    return retry(deps, input.identityId, p, tries, BOOKING_PROMPT[p.prompt]);
  }
  if (parsed.confidence === "low" && parsed.question) {
    if (p.prompt === "price") {
      const ask = parsed.includesMaterials == null ? "materials" : "transport";
      await deps.setPending(input.identityId, BOOKING_PENDING_KIND, {
        ...p,
        tries,
        partial: {
          amountMinor: parsed.amountMinor,
          includesMaterials: parsed.includesMaterials,
          includesTransport: parsed.includesTransport,
          conditions: parsed.conditions,
          ask
        }
      });
    } else {
      await deps.setPending(input.identityId, BOOKING_PENDING_KIND, { ...p, tries });
    }
    return [text2(parsed.question)];
  }
  if (p.prompt === "visit_code") {
    const replies = await finish(deps, input, p, { code: parsed.code });
    if (replies.length === 1 && replies[0]?.kind === "text" && replies[0].body.startsWith("That code does not match")) {
      await deps.setPending(input.identityId, BOOKING_PENDING_KIND, { ...p, tries: 0 });
    }
    return replies;
  }
  return finish(deps, input, p, {
    amount_minor: parsed.amountMinor,
    includes_materials: parsed.includesMaterials ?? false,
    includes_transport: parsed.includesTransport ?? false,
    text: parsed.conditions
  });
}
async function retry(deps, identityId, p, tries, message) {
  if (tries >= MAX_TRIES2) {
    await deps.clearPending(identityId);
    return [text2(`We could not read that. You can finish in the app: ${bookingLatestUrl(deps.siteUrl, p.page)}`)];
  }
  await deps.setPending(identityId, BOOKING_PENDING_KIND, { ...p, tries });
  return [text2(message)];
}
async function finish(deps, input, p, fields) {
  await deps.clearPending(input.identityId);
  const result = await deps.apply({
    userId: input.userId,
    bookingId: p.bookingId,
    action: p.action,
    stateVersion: p.stateVersion,
    // One message applies once, even if the webhook is delivered twice.
    tokenHash: `${p.tokenHash}:in:${input.wamid}`,
    input: fields
  });
  return outcomeReplies(result, deps);
}
var QUOTE_PENDING_KIND = "vendor_quote_input";
var QUOTE_ID = /^lead:(quote|qtype:(fixed|inspection)):([0-9a-f-]{36})$/i;
var money0 = (minor) => money(minor);
var feeRangeMessage = (minMinor, maxMinor) => `The inspection fee must be between ${money0(minMinor)} and ${money0(maxMinor)}.`;
function quotePrompt(type, opts) {
  return type === "fixed" ? "Reply with your price, and say if materials and transport are included, and when you can start. A voice note is fine. Example: \u20A645,000, materials included, transport not, can start tomorrow." : `Reply with your inspection fee, between ${money0(opts.fee_min_minor)} and ${money0(opts.fee_max_minor)}. Example: ${money0(opts.fee_default_minor)}. Next you pick the visit day and time.`;
}
var EARLIEST = /\b(today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:in|within)\s+\d+\s+(?:hour|day|week)s?|next week|this week|this weekend)\b/i;
var STEP_ID = /^(qday|qtime|qnote):([0-9a-f-]{36}|skip:[0-9a-f-]{36}):?([0-9-]*)$/i;
var LAGOS_OFFSET_MS = 60 * 60 * 1e3;
var DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var SLOT_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
var NOTE_MAX = 300;
function lagosDate(ms) {
  const d = new Date(ms + LAGOS_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, "0");
  return {
    key: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    label: `${DAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]}`
  };
}
function slotMs(day, hour) {
  return Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00+01:00`);
}
function hourLabel(hour) {
  return `${hour % 12 === 0 ? 12 : hour % 12}:00 ${hour < 12 ? "AM" : "PM"}`;
}
function dayList(leadId, nowMs, intro) {
  const rows = Array.from({ length: 7 }, (_, i) => {
    const { key, label } = lagosDate(nowMs + i * 24 * 60 * 60 * 1e3);
    return { id: `qday:${leadId}:${key}`, title: i === 0 ? `Today, ${label}` : i === 1 ? `Tomorrow, ${label}` : label };
  });
  return { kind: "list", body: intro, buttonLabel: "Pick a day", rows };
}
function timeList(leadId, day, nowMs) {
  const rows = SLOT_HOURS.filter((h) => slotMs(day, h) > nowMs).map((h) => ({ id: `qtime:${leadId}:${day}-${String(h).padStart(2, "0")}`, title: hourLabel(h) }));
  if (rows.length === 0) return null;
  return { kind: "list", body: "What time can you visit? Times are Lagos time.", buttonLabel: "Pick a time", rows };
}
var NOTE_PROMPT = "Add a note for the buyer if you like, for example what to have ready. Or tap Skip.";
var noteButtons = (leadId) => ({ kind: "buttons", body: NOTE_PROMPT, buttons: [{ id: `qnote:skip:${leadId}`, title: "Skip" }] });
async function handleQuoteStepTap(deps, input) {
  const m = STEP_ID.exec(input.replyId.trim());
  if (!m || !deps.quote) return null;
  const row = await deps.getPending(input.identityId);
  const now = deps.nowMs?.() ?? Date.now();
  const p = row && row.kind === QUOTE_PENDING_KIND ? row.payload : null;
  if (!p || p.type !== "inspection" || p.expiresAtMs < now) {
    if (p) await deps.clearPending(input.identityId);
    return [text2("That offer has timed out. Tap Quote on the lead to start again.")];
  }
  const kind = m[1].toLowerCase();
  const leadPart = m[2];
  const leadId = leadPart.startsWith("skip:") ? leadPart.slice(5) : leadPart;
  if (leadId !== p.leadId) return [text2("That is not the offer you are working on. Tap Quote on the lead to start again.")];
  const keep = { ...p, expiresAtMs: now + QUOTE_TTL_MS };
  if (kind === "qday" && p.step === "day") {
    const day = m[3];
    const allowed2 = Array.from({ length: 7 }, (_, i) => lagosDate(now + i * 24 * 60 * 60 * 1e3).key);
    if (!allowed2.includes(day)) return [dayList(p.leadId, now, "Pick a day from the list.")];
    const times = timeList(p.leadId, day, now);
    if (!times) return [dayList(p.leadId, now, "No time is left on that day. Pick another day.")];
    await deps.setPending(input.identityId, QUOTE_PENDING_KIND, { ...keep, step: "time", day });
    return [times];
  }
  if (kind === "qtime" && p.step === "time" && p.day) {
    const hour = Number(m[3].slice(-2));
    if (!m[3].startsWith(p.day) || !SLOT_HOURS.includes(hour)) return [text2("Pick a time from the list.")];
    if (slotMs(p.day, hour) <= now) {
      const times = timeList(p.leadId, p.day, now);
      return times ? [{ ...times, body: "That time has passed. Pick a later time." }] : [dayList(p.leadId, now, "That time has passed. Pick another day.")];
    }
    const visitAt = new Date(slotMs(p.day, hour)).toISOString();
    await deps.setPending(input.identityId, QUOTE_PENDING_KIND, { ...keep, step: "note", visitAt });
    return [noteButtons(p.leadId)];
  }
  if (kind === "qnote" && p.step === "note" && p.feeMinor != null && p.visitAt) {
    return sendInspectionOffer(deps, { userId: input.userId, identityId: input.identityId, wamid: input.wamid ?? "tap" }, p, "");
  }
  return [text2("That step is no longer open. Tap Quote on the lead to start again.")];
}
async function sendInspectionOffer(deps, input, p, note) {
  if (new Date(p.visitAt ?? "").getTime() <= (deps.nowMs?.() ?? Date.now())) {
    const now = deps.nowMs?.() ?? Date.now();
    await deps.setPending(input.identityId, QUOTE_PENDING_KIND, { ...p, step: "day", day: void 0, visitAt: void 0 });
    return [dayList(p.leadId, now, "That time has passed. Pick a day again.")];
  }
  return sendQuote(deps, input, p, {
    amountMinor: p.feeMinor ?? 0,
    includesMaterials: false,
    includesTransport: false,
    conditions: note,
    earliest: "",
    visitAt: p.visitAt
  });
}
async function handleInspectionStepText(deps, input, p, again) {
  const now = deps.nowMs?.() ?? Date.now();
  if (p.step === "day" || p.step === "time") {
    return [text2("Pick from the list above, or type cancel to stop.")];
  }
  if (p.step === "note") {
    const masked = maskContactDetails(input.text.trim());
    const note = masked.text.slice(0, NOTE_MAX);
    const replies = await sendInspectionOffer(deps, input, p, note);
    return masked.masked ? [text2("We removed contact details from your note. Phone numbers and links are not shared before payment."), ...replies] : replies;
  }
  const parsed = parseBookingInput("counter_amount", input.text);
  if (!parsed.ok || parsed.amountMinor == null) return again(BOOKING_PROMPT.counter_amount);
  const opts = await deps.quote.options(input.userId, p.leadId);
  if (opts.status !== "ok") return [text2(`That request is no longer open. See it here: ${leadUrl(deps, p.leadId)}`)];
  if (parsed.amountMinor < opts.fee_min_minor || parsed.amountMinor > opts.fee_max_minor) {
    return again(feeRangeMessage(opts.fee_min_minor, opts.fee_max_minor));
  }
  await deps.setPending(input.identityId, QUOTE_PENDING_KIND, { ...p, expiresAtMs: now + QUOTE_TTL_MS, step: "day", feeMinor: parsed.amountMinor, tries: 0 });
  return [dayList(p.leadId, now, `Fee: ${money0(parsed.amountMinor)}. Which day can you visit?`)];
}
async function handleQuoteButton(deps, input) {
  if (!deps.quote) return null;
  const stepTap = await handleQuoteStepTap(deps, input);
  if (stepTap) return stepTap;
  const m = QUOTE_ID.exec(input.replyId.trim());
  if (!m) return null;
  const leadId = m[3];
  const opts = await deps.quote.options(input.userId, leadId);
  if (opts.status !== "ok") {
    return [text2(`That request is no longer open. See it here: ${leadUrl(deps, leadId)}`)];
  }
  const now = deps.nowMs?.() ?? Date.now();
  let type = null;
  if (m[2]) type = m[2].toLowerCase();
  else if (opts.allow_fixed && !opts.allow_inspection) type = "fixed";
  else if (opts.allow_inspection && !opts.allow_fixed) type = "inspection";
  if (!type) {
    return [
      {
        kind: "buttons",
        body: "How do you want to quote this job?",
        buttons: [
          { id: `lead:qtype:fixed:${leadId}`, title: "Send quote" },
          { id: `lead:qtype:inspection:${leadId}`, title: "Inspection offer" }
        ]
      }
    ];
  }
  if (type === "fixed" && !opts.allow_fixed || type === "inspection" && !opts.allow_inspection) {
    return [text2("That quote type is not available for this service.")];
  }
  const pending = { leadId, type, expiresAtMs: now + QUOTE_TTL_MS, tries: 0, ...type === "inspection" ? { step: "fee" } : {} };
  await deps.setPending(input.identityId, QUOTE_PENDING_KIND, pending);
  return [text2(quotePrompt(type, opts))];
}
async function handleQuoteText(deps, input) {
  if (!deps.quote) return null;
  const row = await deps.getPending(input.identityId);
  if (!row || row.kind !== QUOTE_PENDING_KIND) return null;
  const now = deps.nowMs?.() ?? Date.now();
  const p = row.payload;
  if (!p.leadId || typeof p.expiresAtMs !== "number" || p.expiresAtMs < now) {
    await deps.clearPending(input.identityId);
    return null;
  }
  if (input.text.trim().toLowerCase() === "cancel") {
    await deps.clearPending(input.identityId);
    return [text2("Quote cancelled. Tap Quote on the lead when you are ready.")];
  }
  const tries = (p.tries ?? 0) + 1;
  const again = async (message) => {
    if (tries >= QUOTE_MAX_TRIES) {
      await deps.clearPending(input.identityId);
      return [text2(`We could not read that. You can send your quote in the app: ${leadUrl(deps, p.leadId)}`)];
    }
    await deps.setPending(input.identityId, QUOTE_PENDING_KIND, { ...p, tries });
    return [text2(message)];
  };
  if (p.partial) {
    const t = input.text.toLowerCase();
    const both = /\bboth\b/.test(t);
    const neither = /\b(neither|none)\b/.test(t);
    const materials = both || /\bmaterials?\b/.test(t) || yesNo(input.text) === true;
    const transport = both || /\btransport\b/.test(t) || yesNo(input.text) === true;
    if (!both && !neither && !materials && !transport && yesNo(input.text) == null) {
      return again("Reply: both, materials, transport, or neither.");
    }
    return sendQuote(deps, input, p, {
      amountMinor: p.partial.amountMinor,
      includesMaterials: materials,
      includesTransport: transport,
      conditions: p.partial.conditions,
      earliest: p.partial.earliest
    });
  }
  if (p.type === "inspection") {
    return handleInspectionStepText(deps, input, p, again);
  }
  const parsed = parseBookingInput(p.type === "fixed" ? "price" : "counter_amount", input.text);
  if (!parsed.ok || parsed.amountMinor == null) {
    return again(p.type === "fixed" ? BOOKING_PROMPT.price : BOOKING_PROMPT.counter_amount);
  }
  const earliest = EARLIEST.exec(input.text)?.[1]?.toLowerCase() ?? "";
  if (p.type === "fixed" && parsed.includesMaterials == null && parsed.includesTransport == null) {
    await deps.setPending(input.identityId, QUOTE_PENDING_KIND, {
      ...p,
      tries,
      partial: { amountMinor: parsed.amountMinor, conditions: parsed.conditions, earliest }
    });
    return [text2("Does that price include materials and transport? Reply: both, materials, transport, or neither.")];
  }
  return sendQuote(deps, input, p, {
    amountMinor: parsed.amountMinor,
    includesMaterials: parsed.includesMaterials ?? false,
    includesTransport: parsed.includesTransport ?? false,
    conditions: parsed.conditions,
    earliest
  });
}
async function sendQuote(deps, input, p, f) {
  const result = await deps.quote.send({
    userId: input.userId,
    leadId: p.leadId,
    type: p.type,
    amountMinor: f.amountMinor,
    breakdown: {
      includesMaterials: f.includesMaterials,
      includesTransport: f.includesTransport,
      earliestAvailability: f.earliest,
      conditions: f.conditions,
      ...f.visitAt ? { visitAt: f.visitAt } : {}
    },
    // One message sends one quote, even if the webhook arrives twice.
    tokenHash: `quote:${p.leadId}:${input.wamid}`
  });
  if (result.status === "error" && result.code === "fee_out_of_range") {
    return [text2(feeRangeMessage(result.min_minor ?? 0, result.max_minor ?? 0))];
  }
  await deps.clearPending(input.identityId);
  if (result.status === "ok" || result.status === "duplicate") {
    const sent = text2(`${p.type === "inspection" ? "Inspection offer" : "Quote"} sent: ${money0(f.amountMinor)}. We will tell you when the buyer replies.`);
    if (p.type === "inspection") return [sent];
    return [
      sent,
      {
        kind: "cta_url",
        body: "Add the items and a note to this quote in the app. Optional.",
        displayText: "Add items and a note",
        url: leadUrl(deps, p.leadId)
      }
    ];
  }
  return [text2(`That quote did not go through. You can send it in the app: ${leadUrl(deps, p.leadId)}`)];
}

// packages/whatsapp-inbound/src/club-join.ts
var CLUB_CODE_STORED_AS = "[club join code]";
var GROUP_LINK_PLACE = "[group link]";
function detectClubJoinCode(text3) {
  const match = /\bJOIN\b[\s:]*(?:(?:IVY\s+)?CLUB\b[\s:]*)?IC[\s-]?([A-Z0-9]{8})\b/i.exec(text3 ?? "");
  return match?.[1] ? match[1].toUpperCase() : null;
}
function clubJoinReply(result) {
  switch (result.outcome) {
    case "already_processed":
      return null;
    case "joined": {
      const where = result.side === "export" ? "Ivy Club (Export)" : "Ivy Club (Import)";
      if (!result.link || !result.side) return { body: `You have joined ${where}. Your group link will arrive soon.` };
      return {
        body: `You have joined ${where}. Your WhatsApp group: ${GROUP_LINK_PLACE}

The group is for club news. Do not share phone numbers, bank details or payment details there.`,
        linkSide: result.side
      };
    }
    case "number_taken":
      return { body: "This WhatsApp number belongs to another AskAlert account, so it cannot join with that code." };
    case "other_number":
      return { body: "Your AskAlert account uses a different WhatsApp number. Send the code from that number, or change your number under Account in the app." };
    case "rate_limited":
      return { body: "Too many tries. Please wait an hour and get a new code on the club page." };
    case "club_off":
      return { body: "Ivy Club is not open for this account." };
    case "error":
      return { body: "That did not work. Please try again in a few minutes." };
    default:
      return { body: "That code has expired or was already used. Open the club page to get a new one." };
  }
}

// packages/whatsapp-inbound/src/plug-join.ts
var PLUG_CODE_STORED_AS = "[invite code]";
function detectPlugJoin(text3) {
  const match = /^\s*JOIN[\s:]+([A-HJKMNP-Z2-9]{4})[\s-]?([A-HJKMNP-Z2-9]{4})\s*[.!]?\s*$/i.exec(text3 ?? "");
  return match?.[1] && match[2] ? (match[1] + match[2]).toUpperCase() : null;
}

// packages/whatsapp-inbound/src/chat-media-copy.ts
var noun = (kind) => kind === "voice" ? "voice note" : "photo";
var VOICE_PAID_COPY = "Voice notes are part of paid plans. Please type your message instead.";
var CHAT_KINDS_COPY = "Only photos and voice notes can be sent in a chat. That file was not sent.";
var TEXT_FIRST_COPY = "Send your message in words first. After that you can send photos in this chat.";
var mediaOffCopy = (kind) => `Not sent: a ${noun(kind)} cannot be sent from WhatsApp right now. ${kind === "image" ? "Open the chat in the AskAlert app to send it." : "Please type your message instead."}`;
function mediaStoredCopy(kind, party, units, hidden) {
  const cost = units ? ` This uses ${units} of your messages.` : "";
  return `We received your ${noun(kind)}. It is being checked, and we will tell you when it reaches ${party}.${cost}${hidden ? " We hid contact details in the caption." : ""}`;
}
function mediaRefusedCopy(kind, reason, of = {}, planUrl = "") {
  if (reason === "voice_not_in_plan") return VOICE_PAID_COPY;
  const people = CHAT_PEOPLE_COPY[reason ?? ""];
  if (people) return people;
  const why = {
    no_allowance: `it uses ${of.units ?? 1} of your messages and you do not have enough left. Upgrade or add credit: ${planUrl}`,
    photo_day_limit: "you have reached the number of photos for today. Try again tomorrow.",
    photos_off: "photos are switched off in chats right now.",
    chat_closed: "that chat is no longer open for messages.",
    too_fast: "you are sending too fast. Wait a few minutes and try again.",
    caption_refused: "the caption does not follow the chat rules. Please keep payments and contact details inside AskAlert.",
    too_large: "the file is too large.",
    wrong_type: "that kind of file cannot be sent here.",
    too_long: `it is longer than ${of.maxSeconds ?? 60} seconds.`
  };
  return `Your ${noun(kind)} was not sent: ${why[reason ?? ""] ?? "we could not get the file. Please send it again."}`;
}

// packages/whatsapp-inbound/src/process-job.ts
var heldMediaOf = (value) => {
  const v = value ?? {};
  if (v.kind !== "image" && v.kind !== "voice" || typeof v.wamid !== "string" || typeof v.graphMediaId !== "string") return null;
  return {
    kind: v.kind,
    wamid: v.wamid,
    graphMediaId: v.graphMediaId,
    caption: typeof v.caption === "string" ? v.caption : null,
    ...typeof v.sha256Hint === "string" ? { sha256Hint: v.sha256Hint } : {}
  };
};
function outboundToPayload(outbound) {
  return { ...outbound };
}
async function waitingBody(store, config, identity, requestRef) {
  const saved = `Your request is saved (ref: ${requestRef}) and will go to vendors once your account is linked.`;
  const url = await claimUrlFor(store, config, identity);
  return url ? `${saved}

Create your account: ${url}` : `${saved}

Reply LINK for your account link.`;
}
async function accountBody(store, config, identity) {
  const site = config.siteUrl.replace(/\/$/, "");
  if (identity.userId) {
    return `Your number is already linked to your AskAlert account. See your requests: ${site}/app/requests/`;
  }
  const url = await claimUrlFor(store, config, identity);
  return url ? `Create your AskAlert account: ${url}` : "I could not make your account link just now. Reply LINK to try again.";
}
async function claimUrlFor(store, config, identity) {
  const claim = await store.createClaimToken?.({ identityId: identity.id, purpose: "buyer_claim" });
  return claim ? `${config.siteUrl.replace(/\/$/, "")}/auth/claim/?token=${encodeURIComponent(claim.token)}` : null;
}
function rateNoticeBody() {
  return "You are sending messages too quickly. Please wait a moment, then try again.";
}
function optOutAck() {
  return "You are unsubscribed from AskAlert WhatsApp messages. Reply START to opt back in.";
}
function optInAck() {
  return "Welcome back. You can message AskAlert on WhatsApp again.";
}
function signInCopy(out, siteUrl) {
  switch (out.result) {
    case "ask":
      return `A sign-in to your AskAlert account was started from ${out.browser ?? "a browser"} on ${out.os ?? "an unknown system"}${out.place ? `, near ${out.place}` : ""}.

Reply 1 to allow, 2 to block. Only allow it if you started it yourself.`;
    case "no_account":
      return `No AskAlert account uses this number yet. Create my account: ${siteUrl.replace(/\/$/, "")}/auth/sign-up/`;
    case "allowed":
      return "Done. Go back to your browser to continue.";
    case "frozen":
      return "Your AskAlert account is now frozen and signed out everywhere. Contact support to unfreeze it.";
    case "blocked":
      return "Blocked. Nobody was signed in. We have emailed you: if you did not start this, change your password.";
    default:
      return "That sign-in code is not active. Start again on the sign-in page and send the new code.";
  }
}
async function writeOutbox(store, config, identity, threadId, idempotencyKey, body, extra) {
  const status = initialOutboxStatus(config, identity.phoneE164);
  const result = await store.enqueueOutbox({
    identityId: identity.id,
    threadId,
    idempotencyKey,
    payload: {
      channel: "whatsapp",
      kind: "text",
      body,
      ...extra
    },
    status
  });
  if (result.inserted && store.recordUsageEvent) {
    await store.recordUsageEvent({
      identityId: identity.id,
      threadId,
      messageKind: String(extra?.kind ?? "text")
    });
  }
  return result.inserted;
}
async function enqueueOutboundList(store, config, identity, threadId, wamid, outbound) {
  let written = 0;
  for (const [index, item] of outbound.entries()) {
    const res = await store.enqueueOutbox({
      identityId: identity.id,
      threadId,
      idempotencyKey: `capture:${wamid}:${index}`,
      payload: outboundToPayload(item),
      status: initialOutboxStatus(config, identity.phoneE164)
    });
    if (res.inserted) {
      written += 1;
      if (store.recordUsageEvent) {
        await store.recordUsageEvent({
          identityId: identity.id,
          threadId,
          messageKind: item.kind
        });
      }
    }
  }
  return written;
}
function isDownloadableKind(kind) {
  return kind === "image" || kind === "audio" || kind === "document" || kind === "video";
}
var RELAY_CANCEL = /^relay:cancel:([0-9a-f-]{36})$/i;
var CANCEL_TITLE = "Not for them? Cancel";
var WINDOW_CODE_STORED_AS = "[turned WhatsApp alerts on]";
var CANCEL_COPY = {
  cancelled: "Cancelled, nothing was sent.",
  withdrawn: "Cancelled. It was taken out of the app chat.",
  already: "That message is already cancelled.",
  delivered: "It has already been delivered, so it cannot be cancelled.",
  sent: "It already went to them, so it cannot be cancelled.",
  too_late: "The 2 minutes to cancel have passed, so it stays sent.",
  not_found: "I could not find a message to cancel."
};
var DEFAULT_QUESTION_EXPIRY_MINUTES = 120;
var RELAY_BUTTON = /^relay:reply:([0-9a-f-]{36})$/i;
var RELAY_PICK = /^relay:pick:([0-9a-f-]{36})$/i;
var CHAT_PICK_HOLD_MINUTES = 10;
var TYPED_STEP_FRESH_KINDS = /* @__PURE__ */ new Set(["vendor_quote_input", "assist_edit_prompt", "vendor_lead_pick"]);
var VENDOR_NOT_SENT_COPY = "I did not send that to anyone. Tap Reply on a buyer message, or Quote or Ask on a lead. To request a service yourself, send menu.";
var relayResultReply = (result, party) => {
  if (result.status === "refused") return MESSAGE_REFUSED_COPY;
  if (result.status === "closed") return "That chat is no longer open.";
  if (result.status === "human_controlled") return HUMAN_WAIT_COPY;
  if (result.status === "failed") {
    if (result.error === "plan_limit_reached") {
      return "Your chat allowance is used up, so this was not sent. Open the AskAlert app to see your plan and how many messages you have left.";
    }
    const people = CHAT_PEOPLE_COPY[result.error ?? ""];
    if (people) return people;
    if (result.error === "rate_limited") return "You are sending messages too fast. Wait a minute and try again.";
    return "Could not send that. Try again in the app.";
  }
  const to = party;
  const forTitle = result.title ? ` for ${result.title}` : "";
  let text3 = `Sent to ${to}${forTitle} \u2713`;
  if (result.filtered) text3 += " We hid contact details.";
  if (result.delivery === "app") {
    text3 += ` They will see it in the app chat: they cannot get it on WhatsApp right now.`;
  } else if (result.delivery === "review") {
    text3 += " It is being checked first.";
  }
  return text3;
};
var sentLine = (to, title, filtered) => `Sent to ${to}${title ? ` for ${title}` : ""} \u2713${filtered ? " We hid contact details." : ""}`;
var sendingLine = (sent, seconds) => sent.replace(/^Sent to ([\s\S]+?) ✓/, (_all, to) => `Sending to ${to} in ${seconds} s.`);
var HUMAN_WAIT_COPY = "A member of the AskAlert team is handling your support chat, so the assistant is paused. Send menu to go back to the assistant.";
var STAFF_HOLDING_COPY = "Thanks. A member of the AskAlert team has your message and will reply here.";
var DRAFT_OPEN_COPY = "You have an unfinished request. Reply Continue, Cancel or Menu.";
var BLOCKED_COPY = "This number cannot use AskAlert chat right now. Please contact support from the AskAlert app.";
var FALLBACK_COPY = "Sorry, I could not handle that message. Send menu to start again.";
var ERROR_COPY = "Something went wrong on our side. Your message was not lost. Please try again in a minute.";
var HUMAN_HOLD_HOURS = 12;
var HOLD_ENDED_COPY = "Support chat closed. Send menu to continue.";
var LEAD_PICK_COPY = "Which lead is this for?";
var RATE_CARD_COPY = "Quotes from your rate card are not available on WhatsApp yet. Here is the normal quote: send your price.";
var CHAT_PICK_COPY = "Which chat is this for?";
var PICK_EXPIRED_COPY = "That question has expired. Send your message again.";
var pickTitles = (titles, max) => titles.map((raw, index) => {
  const clean = raw.replace(/\s+/g, " ").trim() || `Chat ${index + 1}`;
  const seen = titles.slice(0, index).filter((t) => t === raw).length;
  const suffix = seen > 0 ? ` (${seen + 1})` : "";
  return `${clean.slice(0, max - suffix.length)}${suffix}`;
});
var MESSAGE_REFUSED_COPY = "This message can't be sent. Please keep payments and contact details inside AskAlert.";
var relayFailureReply = (relayed, fallback) => relayed.error === "moderator_blocked" ? MESSAGE_REFUSED_COPY : CHAT_PEOPLE_COPY[relayed.error] ?? relayed.message ?? fallback;
async function processInboundEvent(event, config, baseStore, claude, media) {
  const ctx = {};
  const record = async (outcome, errorCode) => {
    try {
      await baseStore.recordOutcome?.({
        identityId: ctx.identity?.id ?? null,
        messageId: ctx.messageId ?? null,
        outcome,
        route: ctx.route ?? null,
        conversationId: ctx.conversationId ?? null,
        errorCode: errorCode ?? null
      });
    } catch {
      baseStore.log(assertLogSafe({ event: "outcome_record_failed" }));
    }
  };
  const answer = async (key, body) => {
    if (!ctx.identity || !ctx.threadId) return 0;
    try {
      return await writeOutbox(baseStore, config, ctx.identity, ctx.threadId, key, body, { replyToInbound: true }) ? 1 : 0;
    } catch {
      return 0;
    }
  };
  let result;
  try {
    result = await processInboundEventInner(event, config, baseStore, ctx, claude, media);
  } catch (err) {
    const errorCode = (err instanceof Error ? err.message : "inbound_failed").slice(0, 60);
    await answer(`error:${event.wamid}`, ERROR_COPY);
    await record("error", errorCode);
    throw err;
  }
  if (result.retry || result.refused) return result;
  if (result.quiet) {
    await record(result.quiet);
    return result;
  }
  if (result.outbox === 0 && ctx.identity && ctx.threadId && Boolean((event.text ?? "").trim() || event.replyId)) {
    const written = await answer(`fallback:${event.wamid}`, FALLBACK_COPY);
    await record("fallback");
    return { ...result, outbox: written };
  }
  await record(ctx.outcome ?? "answered");
  return result;
}
async function processInboundEventInner(event, config, baseStore, ctx, claude, media) {
  let vendorMode = false;
  const enterVendorMode = async () => {
    if (vendorMode) return;
    vendorMode = true;
    await baseStore.markInboundVendorMode?.(event.wamid);
  };
  const store = {
    ...baseStore,
    enqueueOutbox: (input) => {
      if (!ctx.route) ctx.route = input.idempotencyKey.split(":")[0]?.slice(0, 40);
      return baseStore.enqueueOutbox({
        ...input,
        payload: { ...input.payload, replyToInbound: true, ...vendorMode ? { party_mode: "vendor" } : {} }
      });
    },
    // A typed step older than 10 minutes, with a counterpart message delivered since, no longer holds the next text.
    getPendingAction: baseStore.getPendingAction ? async (identityId) => {
      const pendingNow = await baseStore.getPendingAction?.(identityId);
      if (pendingNow && TYPED_STEP_FRESH_KINDS.has(pendingNow.kind) && baseStore.flowYields && baseStore.clearPendingAction) {
        if (await baseStore.flowYields(identityId)) {
          await baseStore.clearPendingAction(identityId);
          return null;
        }
      }
      return pendingNow ?? null;
    } : void 0
  };
  const modesFor = async (who) => {
    const modes = await store.agentModes?.();
    return modes && !who.userId ? { ...modes, autopilot: false } : modes;
  };
  const number = event.waId ? normalizeWaIdToE164(event.waId) : null;
  const userIdHash = event.userId ? await hashWhatsAppUserId(event.userId, config.phoneHashSecret) : null;
  const userIdKey = userIdHash ? usernameAccountKey(userIdHash) : null;
  const hasNumber = number !== null && !isUsernameAccountKey(number);
  let phoneE164 = hasNumber ? number : userIdHash ? await store.senderKey?.(userIdHash) ?? userIdKey : null;
  if (!phoneE164) {
    store.log(assertLogSafe({ event: "skip_bad_wa_id", wamid: event.wamid }));
    return { outbox: 0, quiet: "blocked" };
  }
  const refused = config.replyMode === "off" ? "reply_mode_off" : config.replyMode === "allowlist" && ![phoneE164, userIdKey].some((id) => id && isAllowlisted(config.allowlist, id)) ? "not_allowlisted" : null;
  if (refused && store.recordRefusedContact) {
    const code = detectPhoneVerifyCode(event.text);
    if (code) await store.completePhoneVerification?.({ senderPhoneE164: phoneE164, code, wamid: event.wamid, identityId: null });
    const joinCode = detectClubJoinCode(event.text);
    if (joinCode) await store.clubJoin?.({ senderPhoneE164: phoneE164, code: joinCode, wamid: event.wamid, identityId: null });
    await store.recordRefusedContact({ reason: refused, ...detectCommandKeyword(event.text) === "stop" ? { stopPhone: phoneE164, stopUserIdHash: userIdHash } : { stopPhone: null } });
    return { outbox: 0, refused: true };
  }
  const plugCode = detectPlugJoin(event.text);
  if (plugCode) event = { ...event, text: "Hello" };
  const phoneHash = isUsernameAccountKey(phoneE164) ? null : await hashPhoneE164(phoneE164, config.phoneHashSecret);
  const inboundAt = new Date(event.timestamp * 1e3).toISOString();
  const { identity, created } = await store.upsertIdentity({
    phoneE164,
    phoneHash,
    userIdHash,
    userIdSealed: event.userId ? await sealWhatsAppUserId(event.userId, config.phoneHashSecret) : null,
    waProfileName: event.profileName,
    inboundAt
  });
  phoneE164 = identity.phoneE164;
  config = { ...config, allowlist: [...config.allowlist, phoneE164] };
  ctx.identity = identity;
  await store.lockIdentity(identity.id);
  try {
    const buyerId = await store.ensureBuyer(identity.id, event.profileName ?? "");
    if (created || !identity.optedInAt) {
      await store.recordConsent(identity.id);
    }
    const rate = await store.bumpInboundRate(identity.id, config.inboundRatePerMinute);
    const thread = await store.findOrCreateThread(identity.id);
    ctx.threadId = thread.id;
    const titleFor = async (conversationId) => {
      if (!conversationId || !store.chatTitle) return null;
      try {
        return await store.chatTitle({ identityId: identity.id, conversationId });
      } catch {
        return null;
      }
    };
    const passPhones = async (body, scope) => {
      try {
        return await store.relayPhonePass?.({ body, ...scope }) ?? { body, kept: [] };
      } catch {
        return { body, kept: [] };
      }
    };
    const textToHold = async (text3) => {
      const phones = await passPhones(text3, { identityId: identity.id });
      return restoreKeptPhones(redactAccountNumbers(maskContactDetails(phones.body).text).text, phones.kept);
    };
    const wasHidden = async (text3, conversationId) => maskContactDetails((await passPhones(text3, conversationId ? { conversationId } : {})).body).masked;
    const partyFor = async (conversationId, fallback) => {
      if (conversationId && store.chatParty) {
        try {
          const name = await store.chatParty({ identityId: identity.id, conversationId });
          if (name) return name;
        } catch {
        }
      }
      return `the ${fallback}`;
    };
    let outbox = 0;
    const confirmSent = async (key, sent, messageId, delivery, undo) => {
      const seconds = undo?.state === "held" ? undo.seconds ?? 0 : 0;
      const body = seconds > 0 ? sendingLine(sent, seconds) : sent;
      if (!messageId || !store.cancelRelay || delivery === "review" || undo?.state === "off") {
        if (await writeOutbox(store, config, identity, thread.id, key, body)) outbox += 1;
        return;
      }
      const res = await store.enqueueOutbox({
        identityId: identity.id,
        threadId: thread.id,
        idempotencyKey: key,
        payload: {
          channel: "whatsapp",
          kind: "buttons",
          body,
          buttons: [{ id: `relay:cancel:${messageId}`, title: CANCEL_TITLE }],
          // The database starts the seconds when this has gone, and sends `sentLine` when the message itself has gone.
          ...seconds > 0 ? { undoFor: messageId, undoSeconds: seconds, sentLine: sent } : {}
        },
        status: initialOutboxStatus(config, identity.phoneE164)
      });
      if (res.inserted) outbox += 1;
    };
    const sentId = (result) => result.status === "sent" ? result.messageId : void 0;
    const askWhichChat = async (all, payload) => {
      await store.setPendingAction?.(
        identity.id,
        "relay_chat_pick",
        payload,
        CHAT_PICK_HOLD_MINUTES
      );
      const options = all.slice(0, 10);
      const parties = await Promise.all(
        options.map(async (o) => {
          try {
            return await store.chatParty?.({ identityId: identity.id, conversationId: o.conversationId }) ?? null;
          } catch {
            return null;
          }
        })
      );
      const partyCounts = /* @__PURE__ */ new Map();
      for (const name of parties) if (name) partyCounts.set(name, (partyCounts.get(name) ?? 0) + 1);
      const labelFor = (i) => {
        const name = parties[i];
        return name && partyCounts.get(name) === 1 ? name : options[i].title;
      };
      const titles = pickTitles(options.map((_, i) => labelFor(i)), options.length <= 3 ? 20 : 24);
      const askBody = [
        CHAT_PICK_COPY,
        ...options.map((o, i) => `${i + 1}. ${parties[i] ? `${parties[i]}, ` : ""}${o.title}`)
      ].join("\n");
      const asked = await store.enqueueOutbox({
        identityId: identity.id,
        threadId: thread.id,
        idempotencyKey: `relay-ask:${event.wamid}`,
        payload: options.length <= 3 ? {
          channel: "whatsapp",
          kind: "interactive_buttons",
          body: askBody,
          buttons: options.map((o, i) => ({ id: `relay:pick:${o.conversationId}`, title: titles[i] ?? `Chat ${i + 1}` }))
        } : {
          channel: "whatsapp",
          kind: "list",
          body: CHAT_PICK_COPY,
          buttonLabel: "Choose chat",
          rows: options.map((o, i) => ({
            id: `relay:pick:${o.conversationId}`,
            title: titles[i] ?? `Chat ${i + 1}`,
            description: o.title.slice(0, 72)
          }))
        },
        status: initialOutboxStatus(config, identity.phoneE164)
      });
      if (asked.inserted) outbox += 1;
      ctx.outcome = "ambiguous";
    };
    const sendChatMedia = async (file, check, key) => {
      const tell = async (body) => {
        if (await writeOutbox(store, config, identity, thread.id, key, body)) outbox += 1;
      };
      const conversationId = check.conversationId;
      const planUrl = `${config.siteUrl.replace(/\/$/, "")}${check.role === "vendor" ? "/vendor/plan/" : "/app/plan/"}`;
      ctx.conversationId = conversationId;
      if (check.role === "vendor") await enterVendorMode();
      ctx.outcome = "refused";
      if (!check.allowed) return tell(mediaRefusedCopy(file.kind, check.reason, check, planUrl));
      if (!media?.receiveChat) return tell(mediaOffCopy(file.kind));
      let stored;
      try {
        stored = await media.receiveChat({ ...file, identityId: identity.id, conversationId, maxSeconds: check.maxSeconds ?? 60 });
      } catch {
        store.log(assertLogSafe({ event: "chat_media_failed", wamid: event.wamid, code: "failed" }));
        stored = { status: "refused", reason: "failed" };
      }
      if (stored.status === "duplicate") return;
      if (stored.status !== "stored") return tell(mediaRefusedCopy(file.kind, stored.reason, check, planUrl));
      ctx.outcome = "routed";
      await tell(mediaStoredCopy(file.kind, await partyFor(conversationId, check.role === "vendor" ? "buyer" : "vendor"), stored.units, stored.filtered === true));
    };
    if (!rate.allowed) {
      if (rate.noticeNeeded) {
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `rate:${identity.id}:${inboundAt.slice(0, 16)}`,
          rateNoticeBody()
        );
        if (inserted) outbox += 1;
      }
      store.log(
        assertLogSafe({
          event: "rate_limited",
          identity: phoneLogToken(phoneE164),
          wamid: event.wamid
        })
      );
      return { outbox, quiet: "rate_limited" };
    }
    const loginCode = store.signIn ? detectLoginCode(event.text) : null;
    const clubCode = detectClubJoinCode(event.text);
    const windowCode = event.replyId ? null : detectWindowCode(event.text);
    const rawBody = (loginCode ? "[sign-in code]" : clubCode ? CLUB_CODE_STORED_AS : windowCode ? WINDOW_CODE_STORED_AS : plugCode ? PLUG_CODE_STORED_AS : event.text) ?? (event.kind === "unsupported" ? "[unsupported]" : event.kind === "audio" ? "[voice note]" : null);
    let storedBody = rawBody;
    let filtered = false;
    if (storedBody) {
      const masked = maskContactDetails(storedBody);
      const noNumbers = redactAccountNumbers(masked.text);
      storedBody = noNumbers.text;
      filtered = masked.masked || noNumbers.redacted;
    }
    const mediaRef = event.mediaRef ? { ...event.mediaRef } : event.location ? { location: event.location } : null;
    const messageInsert = await store.insertInboundMessage({
      threadId: thread.id,
      wamid: event.wamid,
      kind: event.kind,
      body: storedBody,
      mediaRef,
      metaTimestamp: inboundAt,
      filtered
    });
    ctx.messageId = messageInsert.id ?? null;
    if (!messageInsert.inserted) {
      store.log(assertLogSafe({ event: "duplicate_wamid", wamid: event.wamid }));
      if (config.mediaDownload && media && event.kind === "audio" && event.mediaRef?.id) {
        try {
          await media.ingest({
            messageId: messageInsert.id,
            threadId: thread.id,
            identityId: identity.id,
            userId: identity.userId,
            requestId: thread.requestId ?? null,
            kind: "audio",
            graphMediaId: event.mediaRef.id,
            mimeHint: event.mediaRef.mimeType,
            sha256Hint: event.mediaRef.sha256,
            pilotOverride: config.pilotCaptureOverride || identity.pilotCaptureOverride
          });
        } catch (err) {
          const code = err instanceof Error ? err.message : "failed";
          if (code === "stt_retry") {
            return { outbox: 0, retry: true, errorCode: "stt_upstream" };
          }
        }
      }
      return { outbox: 0, quiet: "duplicate" };
    }
    if (store.markThreadInbound) {
      await store.markThreadInbound({
        threadId: thread.id,
        inboundAt,
        humanControlled: Boolean(thread.humanControlled)
      });
    }
    if (plugCode) await store.plugJoin?.({ identityId: identity.id, code: plugCode });
    if (store.signIn && !identity.blocked && !refused) {
      const answer = loginCode || event.replyId ? null : /^\s*([12])\s*$/.exec(event.text ?? "")?.[1];
      const aboutChat = Boolean(event.contextWamid && store.isVendorMessage && await store.isVendorMessage(identity.id, event.contextWamid));
      const blocked = !loginCode && !aboutChat && /^\s*block\s*$/i.test(event.text ?? "") && await store.signIn.block?.(phoneE164) === true;
      const out = blocked ? { result: "frozen" } : loginCode ? await store.signIn.code(loginCode, phoneE164, event.wamid) : answer ? await store.signIn.reply(phoneE164, answer === "1", event.wamid) : null;
      if (out && out.result !== "none") {
        if (out.result === "duplicate") return { outbox, quiet: "duplicate" };
        if (out.result === "locked") return { outbox, quiet: "rate_limited" };
        if (await writeOutbox(store, config, identity, thread.id, `login:${event.wamid}`, signInCopy(out, config.siteUrl))) outbox += 1;
        return { outbox };
      }
    }
    if (store.accountCheck && !identity.blocked && !["stop", "start"].includes(detectCommandKeyword(event.text) ?? "")) {
      const stopped = await store.accountCheck(identity.id);
      if (stopped) {
        if (stopped.notice && await writeOutbox(store, config, identity, thread.id, `account:${event.wamid}`, stopped.notice, { serviceWindowOnly: true })) outbox += 1;
        return { outbox, quiet: "blocked", clearPayload: true };
      }
    }
    if (clubCode && store.clubJoin && !identity.blocked) {
      const joined = await store.clubJoin({ senderPhoneE164: phoneE164, code: clubCode, wamid: event.wamid, identityId: identity.id });
      store.log(assertLogSafe({ event: "club_join_result", outcome: joined.outcome, side: joined.side ?? null }));
      const reply = clubJoinReply(joined);
      if (reply && await writeOutbox(store, config, identity, thread.id, `club-join:${event.wamid}`, reply.body, {
        serviceWindowOnly: true,
        ...reply.linkSide ? { clubGroupLink: reply.linkSide } : {}
      })) outbox += 1;
      return { outbox, clearPayload: true };
    }
    if (windowCode && !identity.blocked) {
      const used = windowCode.code && store.useWindowCode ? await store.useWindowCode({ identityId: identity.id, code: windowCode.code, wamid: event.wamid }) : { outcome: "expired" };
      store.log(assertLogSafe({ event: "window_code_result", outcome: used.outcome }));
      if (used.outcome === "again") return { outbox, quiet: "duplicate", clearPayload: true };
      const reply = used.outcome === "opened" && "body" in used && used.body ? used.body : WINDOW_COPY.codeExpired;
      if (await writeOutbox(store, config, identity, thread.id, `window-set:${event.wamid}`, reply, { serviceWindowOnly: true })) outbox += 1;
      return { outbox, clearPayload: true };
    }
    const heard = /^voice:(yes|no)$/.exec(event.replyId ?? "")?.[1];
    let fromVoice = false;
    if (heard && !identity.blocked && store.getPendingAction && store.clearPendingAction) {
      const kept = await store.getPendingAction(identity.id);
      const words = kept?.kind === "voice_heard" && typeof kept.payload.body === "string" ? kept.payload.body : null;
      if (words) await store.clearPendingAction(identity.id);
      if (!words || heard === "no") {
        const body = words ? "No problem. Send another voice note, or type what you need." : PICK_EXPIRED_COPY;
        if (await writeOutbox(store, config, identity, thread.id, `voice-answer:${event.wamid}`, body)) outbox += 1;
        return { outbox };
      }
      event = { ...event, kind: "text", text: words, replyId: void 0 };
      fromVoice = true;
    }
    if (store.chatMediaCheck && event.mediaRef?.id && !identity.blocked && !detectCommandKeyword(event.text) && (event.kind === "image" || event.kind === "audio" || event.kind === "document" || event.kind === "video")) {
      const kind = event.kind === "audio" ? "voice" : "image";
      const waiting = await store.getPendingAction?.(identity.id) ?? null;
      const say = async (body) => {
        if (await writeOutbox(store, config, identity, thread.id, `chat-media:${event.wamid}`, body)) outbox += 1;
        return { outbox };
      };
      const isFile = event.kind === "document" || event.kind === "video";
      if (waiting?.kind === "buyer_ask_prompt" || waiting?.kind === "vendor_ask_prompt") return say(isFile ? CHAT_KINDS_COPY : TEXT_FIRST_COPY);
      const replyTo2 = waiting?.kind === "relay_reply" ? String(waiting.payload.conversationId ?? "") || null : null;
      const open = replyTo2 ? null : (await store.loadConversationState(thread.id)).session;
      const elsewhere = !replyTo2 && (open !== null && open.step !== "done" && open.step !== "cancelled" || identity.identityState === "vendor_intake");
      const swiped = Boolean(event.contextWamid && store.isVendorMessage && await store.isVendorMessage(identity.id, event.contextWamid));
      const route = await store.chatMediaCheck({
        identityId: identity.id,
        kind,
        wamid: event.wamid,
        contextWamid: event.contextWamid ?? null,
        conversationId: replyTo2
      });
      if (route.status === "duplicate") return { outbox, quiet: "duplicate" };
      if (!elsewhere || swiped) {
        const file = {
          kind,
          wamid: event.wamid,
          graphMediaId: event.mediaRef.id,
          ...event.mediaRef.sha256 ? { sha256Hint: event.mediaRef.sha256 } : {},
          caption: event.text ? await textToHold(event.text) : null
        };
        if (isFile && (route.status === "target" || route.status === "ask")) return say(CHAT_KINDS_COPY);
        if (route.status === "target") {
          if (replyTo2) await store.clearPendingAction?.(identity.id);
          if (!thread.staffHeld || await store.expireHumanHold?.(thread.id, HUMAN_HOLD_HOURS)) {
            await sendChatMedia({ ...file, caption: event.text ?? null }, route, `chat-media:${event.wamid}`);
            return { outbox };
          }
        } else if (route.status === "ask" && route.options?.length && !thread.staffHeld) {
          if (route.role === "vendor") await enterVendorMode();
          await askWhichChat(route.options, { media: file });
          return { outbox };
        } else if (route.status === "lead") {
          await enterVendorMode();
          return say(TEXT_FIRST_COPY);
        } else if (route.status === "closed") {
          return say(mediaRefusedCopy(kind, "chat_closed"));
        }
      }
      if (event.kind === "audio" && route.voiceAllowed === false && !thread.staffHeld && !thread.humanControlled) return say(VOICE_PAID_COPY);
    }
    let captureEvent = event;
    let skipCaptureForMedia = false;
    let voiceConfirm = null;
    if (config.mediaDownload && media && isDownloadableKind(event.kind) && event.mediaRef?.id) {
      try {
        const outcome = await media.ingest({
          messageId: messageInsert.id,
          threadId: thread.id,
          identityId: identity.id,
          userId: identity.userId,
          requestId: thread.requestId ?? null,
          kind: event.kind,
          graphMediaId: event.mediaRef.id,
          mimeHint: event.mediaRef.mimeType,
          sha256Hint: event.mediaRef.sha256,
          pilotOverride: config.pilotCaptureOverride || identity.pilotCaptureOverride
        });
        if (outcome.status !== "stored") {
          skipCaptureForMedia = true;
          if (outcome.politeBody) {
            const inserted = await writeOutbox(
              store,
              config,
              identity,
              thread.id,
              `media-polite:${event.wamid}`,
              outcome.politeBody
            );
            if (inserted) outbox += 1;
          }
        } else if (outcome.transcript) {
          const masked = maskContactDetails(outcome.transcript);
          let spoken = masked.text;
          const parsed = parseFreeTextRequest(spoken);
          if ((outcome.lowConfidence || parsed.confidence !== "high") && claude) {
            const normalised = await normaliseTranscript(
              spoken,
              constrainedOptionsForPrompt(),
              claude
            );
            spoken = maskContactDetails(normalised.text).text;
          }
          if (event.kind === "audio" && store.setPendingAction) {
            if (store.updateMessageBody) await store.updateMessageBody(messageInsert.id, spoken);
            await store.setPendingAction(identity.id, "voice_heard", { body: spoken.slice(0, 1500) }, DEFAULT_QUESTION_EXPIRY_MINUTES);
            const asked = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: `voice-heard:${event.wamid}`,
              payload: {
                channel: "whatsapp",
                kind: "buttons",
                body: `I heard: "${spoken.slice(0, 900)}"

Is that right?`,
                buttons: [{ id: "voice:yes", title: "Yes, that is right" }, { id: "voice:no", title: "No, try again" }]
              },
              status: initialOutboxStatus(config, identity.phoneE164)
            });
            if (asked.inserted) outbox += 1;
            return { outbox };
          }
          captureEvent = { ...event, text: spoken };
          if (store.updateMessageBody) {
            await store.updateMessageBody(messageInsert.id, spoken);
          }
          if (outcome.lowConfidence) {
            skipCaptureForMedia = true;
            voiceConfirm = outcome.politeBody ?? "Low quality, please confirm the service, quantity, date and location.";
          } else if (event.kind === "audio") {
            voiceConfirm = "I transcribed your voice note. Please confirm the service, quantity, date and location.";
          }
        }
      } catch (err) {
        const code = err instanceof Error ? err.message : "failed";
        store.log(
          assertLogSafe({
            event: "media_ingest_failed",
            wamid: event.wamid,
            code: code === "stt_retry" ? "stt_retry" : "failed"
          })
        );
        if (code === "stt_retry") {
          return { outbox, retry: true, errorCode: "stt_upstream" };
        }
      }
    }
    const keyword = detectCommandKeyword(event.text);
    if (keyword === "stop") {
      await store.setOptOut(identity.id, inboundAt);
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `optout:${event.wamid}`,
        optOutAck(),
        { optOutConfirmation: true, serviceWindowOnly: true }
      );
      if (inserted) outbox += 1;
      return { outbox };
    }
    if (keyword === "start") {
      await store.setOptIn(identity.id, inboundAt);
      if (store.setHumanControlled && !thread.staffHeld) {
        await store.setHumanControlled(thread.id, false);
      }
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `optin:${event.wamid}`,
        optInAck()
      );
      if (inserted) outbox += 1;
      return { outbox };
    }
    if (identity.blocked) {
      store.log(assertLogSafe({ event: "blocked_identity", identity: phoneLogToken(phoneE164) }));
      if (await writeOutbox(store, config, identity, thread.id, `blocked:${identity.id}:${inboundAt.slice(0, 10)}`, BLOCKED_COPY)) outbox += 1;
      return { outbox, quiet: "blocked" };
    }
    const waitTap = /^wait:(send|cancel):([0-9a-f-]{36})$/.exec(event.replyId ?? "");
    const waitWord = /^\s*(yes|no)\s*$/i.exec(event.replyId ? "" : event.text ?? "");
    const waitId = waitTap ? waitTap[2] : waitWord ? await store.pendingWaitingConfirm?.(identity.id) ?? null : null;
    if (waitId && store.confirmWaiting) {
      const send = waitTap ? waitTap[1] === "send" : waitWord[1].toLowerCase() === "yes";
      const result = await store.confirmWaiting({ requestId: waitId, identityId: identity.id, send });
      const body = !send && result.ok ? `Cancelled. Request ${result.requestRef ?? ""} was not sent to any vendor.` : result.ok ? `Done. Request ${result.requestRef ?? ""} is now going to vendors.` : result.reason === "plan_limit" ? `You have used your plan's requests for this month, so this one is not sent yet. See ${config.siteUrl.replace(/\/$/, "")}/app/requests/` : "That request is no longer waiting.";
      if (await writeOutbox(store, config, identity, thread.id, `wait-answer:${event.wamid}`, body)) outbox += 1;
      return { outbox };
    }
    const verifyCode = detectPhoneVerifyCode(event.text);
    if (verifyCode && store.completePhoneVerification) {
      const result = await store.completePhoneVerification({
        senderPhoneE164: phoneE164,
        code: verifyCode,
        wamid: event.wamid,
        identityId: identity.id
      });
      store.log(
        assertLogSafe({
          event: "phone_verify_result",
          wamid: event.wamid,
          outcome: result.outcome
        })
      );
      if (result.outcome !== "already_processed") {
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `verify:${event.wamid}`,
          phoneVerifyReplyBody(result.outcome, {
            senderAvailable: result.senderAvailable,
            mergedRequests: result.mergedRequests
          })
        );
        if (inserted) outbox += 1;
      }
      return { outbox };
    }
    if (thread.staffHeld) {
      if (store.expireHumanHold && await store.expireHumanHold(thread.id, HUMAN_HOLD_HOURS)) {
        thread.staffHeld = false;
        thread.humanControlled = false;
        if (await writeOutbox(store, config, identity, thread.id, `hold-ended:${event.wamid}`, HOLD_ENDED_COPY)) outbox += 1;
      } else {
        await writeOutbox(store, config, identity, thread.id, `human-wait:${event.wamid}`, STAFF_HOLDING_COPY);
        return { outbox, quiet: "human_handoff" };
      }
    }
    const chatWord = event.replyId ? null : detectChatWord(event.text);
    if (chatWord && store.chatWord) {
      const result = await store.chatWord(identity.id, chatWord, event.contextWamid ?? null);
      if (result !== "none") {
        if (await writeOutbox(store, config, identity, thread.id, `chat-word:${event.wamid}`, chatWordReply(chatWord, result))) outbox += 1;
        return { outbox };
      }
    }
    if (keyword === "help") {
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `help:${event.wamid}`,
        helpBody(store.isVendorIdentity && await store.isVendorIdentity(identity.id) ? "vendor" : "buyer")
      );
      if (inserted) outbox += 1;
      return { outbox };
    }
    if (store.bank && identity.userId && store.getPendingAction && store.setPendingAction && store.clearPendingAction) {
      const bankDeps = {
        ...store.bank,
        getPending: store.getPendingAction,
        setPending: store.setPendingAction,
        clearPending: store.clearPendingAction
      };
      const typedBank = (captureEvent.text ?? event.text ?? "").trim();
      const bankReplies = event.replyId ? await handleBankButton(bankDeps, { userId: identity.userId, identityId: identity.id, replyId: event.replyId }) : typedBank ? await handleBankText(bankDeps, { userId: identity.userId, identityId: identity.id, text: typedBank }) : null;
      if (bankReplies) {
        for (const [index, reply] of bankReplies.entries()) {
          const key = `bank:${event.wamid}:${index}`;
          if (reply.kind === "text") {
            if (await writeOutbox(store, config, identity, thread.id, key, reply.body)) outbox += 1;
          } else if (reply.kind === "list") {
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: key,
              payload: { channel: "whatsapp", kind: "list", body: reply.body, buttonLabel: reply.buttonLabel, rows: reply.rows },
              status: initialOutboxStatus(config, identity.phoneE164)
            });
            if (inserted.inserted) outbox += 1;
          } else if (reply.kind === "buttons") {
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: key,
              payload: { channel: "whatsapp", kind: "buttons", body: reply.body, buttons: reply.buttons },
              status: initialOutboxStatus(config, identity.phoneE164)
            });
            if (inserted.inserted) outbox += 1;
          }
        }
        store.log(assertLogSafe({ event: "bank_inbound", wamid: event.wamid, replies: bankReplies.length }));
        return { outbox };
      }
    }
    {
      const typedWord = (event.text ?? "").trim().toLowerCase();
      let leadCmd = event.replyId ? parseLeadActionButtonReply(event.replyId) : null;
      let pickedFor = null;
      const pickTap = event.replyId ? parseLeadPickButtonReply(event.replyId) : null;
      if (pickTap && store.getPendingAction) {
        const prior = await store.getPendingAction(identity.id);
        const wanted = prior?.kind === "vendor_lead_pick" ? prior.payload.action : null;
        if (wanted === "quote" || wanted === "rate_card" || wanted === "decline") {
          leadCmd = { action: wanted, leadId: pickTap.leadId };
          pickedFor = pickTap.leadId;
          await store.clearPendingAction?.(identity.id);
        }
      }
      const typedQuote = !event.replyId && !keyword && typedWord === "quote" && Boolean(store.isVendorIdentity && await store.isVendorIdentity(identity.id));
      if (typedQuote) leadCmd = { action: "quote", leadId: null };
      if (leadCmd && (typedQuote || pickedFor || leadCmd.leadId === null || leadCmd.action === "rate_card")) {
        await enterVendorMode();
        let leadId = leadCmd.leadId;
        if (!leadId && event.contextWamid && store.leadForWamid) leadId = await store.leadForWamid(identity.id, event.contextWamid);
        if (!leadId) {
          const open = store.listOpenVendorLeads ? await store.listOpenVendorLeads(identity.id) : [];
          if (open.length === 1) leadId = open[0].leadId;
          else if (open.length === 0) {
            const none = leadCmd.action === "decline" ? "There is no open lead to decline." : "There is no open lead to quote. When a new lead arrives, tap Quote on it. To answer a buyer, tap Reply on their message or type your message.";
            ctx.outcome = "answered";
            if (await writeOutbox(store, config, identity, thread.id, `lead-none:${event.wamid}`, none)) outbox += 1;
            return { outbox };
          } else if (store.setPendingAction) {
            const labels = await Promise.all(
              open.slice(0, 10).map(async (lead) => {
                try {
                  return await store.leadLabel?.({ identityId: identity.id, leadId: lead.leadId }) ?? null;
                } catch {
                  return null;
                }
              })
            );
            const counts = /* @__PURE__ */ new Map();
            for (const l of labels) if (l?.party) counts.set(l.party, (counts.get(l.party) ?? 0) + 1);
            const options = open.slice(0, 10).map((lead, i) => ({ lead, party: labels[i]?.party ?? null, title: labels[i]?.title ?? lead.label }));
            const names = pickTitles(
              options.map((o) => o.party && counts.get(o.party) === 1 ? o.party : o.title),
              options.length <= 3 ? 20 : 24
            );
            await store.setPendingAction(identity.id, "vendor_lead_pick", { action: leadCmd.action }, CHAT_PICK_HOLD_MINUTES);
            const askBody = [LEAD_PICK_COPY, ...options.map((o, i) => `${i + 1}. ${o.party ? `${o.party}, ` : ""}${o.title}`)].join("\n");
            const asked = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: `lead-which:${event.wamid}`,
              payload: options.length <= 3 ? { channel: "whatsapp", kind: "interactive_buttons", body: askBody, buttons: options.map((o, i) => ({ id: `lead:pick:${o.lead.leadId}`, title: names[i] ?? `Lead ${i + 1}` })) } : {
                channel: "whatsapp",
                kind: "list",
                body: LEAD_PICK_COPY,
                buttonLabel: "Choose lead",
                rows: options.map((o, i) => ({ id: `lead:pick:${o.lead.leadId}`, title: names[i] ?? `Lead ${i + 1}`, description: o.title.slice(0, 72) }))
              },
              status: initialOutboxStatus(config, identity.phoneE164)
            });
            if (asked.inserted) outbox += 1;
            ctx.outcome = "ambiguous";
            return { outbox };
          }
        }
        if (leadId) {
          if (leadCmd.action === "rate_card") {
            if (await writeOutbox(store, config, identity, thread.id, `rate-card-note:${event.wamid}`, RATE_CARD_COPY)) outbox += 1;
          }
          event.replyId = `lead:${leadCmd.action === "decline" ? "decline" : "quote"}:${leadId}`;
        }
      }
    }
    if (store.booking && identity.userId && store.getPendingAction && store.setPendingAction && store.clearPendingAction) {
      const deps = {
        ...store.booking,
        getPending: store.getPendingAction,
        setPending: store.setPendingAction,
        clearPending: store.clearPendingAction
      };
      const typed = (captureEvent.text ?? event.text ?? "").trim();
      let replies = null;
      if (event.replyId) {
        replies = await handleQuoteButton(deps, { userId: identity.userId, identityId: identity.id, replyId: event.replyId }) ?? await handleBookingButton(deps, { userId: identity.userId, identityId: identity.id, replyId: event.replyId });
      } else if (typed) {
        replies = await handleQuoteText(deps, { userId: identity.userId, identityId: identity.id, text: typed, wamid: event.wamid }) ?? await handleBookingText(deps, { userId: identity.userId, identityId: identity.id, text: typed, wamid: event.wamid });
      }
      if (replies) {
        for (const [index, reply] of replies.entries()) {
          const key = `booking:${event.wamid}:${index}`;
          if (reply.kind === "text") {
            if (await writeOutbox(store, config, identity, thread.id, key, reply.body)) outbox += 1;
          } else if (reply.kind === "buttons") {
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: key,
              payload: { channel: "whatsapp", kind: "buttons", body: reply.body, buttons: reply.buttons },
              status: initialOutboxStatus(config, identity.phoneE164)
            });
            if (inserted.inserted) outbox += 1;
          } else if (reply.kind === "list") {
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: key,
              payload: { channel: "whatsapp", kind: "list", body: reply.body, buttonLabel: reply.buttonLabel, rows: reply.rows },
              status: initialOutboxStatus(config, identity.phoneE164)
            });
            if (inserted.inserted) outbox += 1;
          } else {
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: key,
              payload: { channel: "whatsapp", kind: "cta_url", body: reply.body, displayText: reply.displayText, url: reply.url },
              status: initialOutboxStatus(config, identity.phoneE164)
            });
            if (inserted.inserted) outbox += 1;
          }
        }
        store.log(assertLogSafe({ event: "booking_inbound", wamid: event.wamid, replies: replies.length }));
        return { outbox };
      }
    }
    const cancelTap = event.replyId ? RELAY_CANCEL.exec(event.replyId) : null;
    if (cancelTap?.[1] && store.cancelRelay) {
      const status = await store.cancelRelay({ identityId: identity.id, messageId: cancelTap[1] });
      if (await writeOutbox(store, config, identity, thread.id, `relay-cancel:${event.wamid}`, CANCEL_COPY[status])) outbox += 1;
      return { outbox };
    }
    const choose = event.replyId ? parseChooseButtonReply(event.replyId) : null;
    if (choose) {
      if (!identity.userId || !store.acceptQuoteChoice) {
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `choose-link:${event.wamid}`,
          "Link your account in the app to accept a quote from WhatsApp, or open the compare page."
        );
        if (inserted) outbox += 1;
        return { outbox };
      }
      const result = await store.acceptQuoteChoice({
        requestId: choose.requestId,
        choice: choose.choice,
        buyerUserId: identity.userId,
        quoteId: choose.quoteId,
        listAtSeconds: choose.listAtSeconds
      });
      if (result.ok) {
        if (result.notice && !identity.optedOutAt) {
          const link = `${config.siteUrl.replace(/\/$/, "")}${webLinks.request(choose.requestId)}`;
          const inserted = await writeOutbox(
            store,
            config,
            identity,
            thread.id,
            `choose-notice:${event.wamid}`,
            `${result.notice}

Open: ${link}`,
            { notificationEvent: "payment_due" }
          );
          if (inserted) outbox += 1;
        }
      } else {
        const changed = result.error === "offer_changed";
        const link = `${config.siteUrl.replace(/\/$/, "")}${webLinks.request(choose.requestId)}`;
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `choose:${event.wamid}`,
          changed ? `That offer has changed since this message was sent, so nothing was booked. See the current options: ${link}` : "That option is no longer available. Open the app to compare the others."
        );
        if (inserted) outbox += 1;
      }
      store.log(
        assertLogSafe({
          event: "buyer_choose_quote",
          requestId: choose.requestId,
          choice: choose.choice,
          ok: result.ok
        })
      );
      return { outbox };
    }
    const assistBtn = event.replyId ? parseAssistSuggestionButtonReply(event.replyId) : null;
    if (assistBtn) {
      if (assistBtn.action === "edit" && store.setPendingAction) {
        await store.setPendingAction(identity.id, "assist_edit_prompt", {
          suggestionId: assistBtn.suggestionId
        });
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `assist-edit:${event.wamid}`,
          "Type the reply you want to send. We will show it as AskAlert assistant."
        );
        if (inserted) outbox += 1;
        return { outbox };
      }
      if (store.resolveAssistSuggestion) {
        const resolved = await store.resolveAssistSuggestion({
          suggestionId: assistBtn.suggestionId,
          action: assistBtn.action,
          skipReason: assistBtn.action === "skip" ? "Skipped on WhatsApp" : null
        });
        const body = resolved.ok ? assistBtn.action === "skip" ? "Skipped \u2014 nothing was sent to the vendor." : "Sent as AskAlert assistant." : resolved.message ?? resolved.error ?? "Could not update that draft.";
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `assist:${assistBtn.action}:${event.wamid}`,
          body
        );
        if (inserted) outbox += 1;
        store.log(
          assertLogSafe({
            event: "assist_suggestion_resolve",
            action: assistBtn.action,
            suggestionId: assistBtn.suggestionId,
            ok: resolved.ok
          })
        );
        return { outbox };
      }
    }
    const ask = event.replyId ? parseAskQuestionButtonReply(event.replyId) : null;
    if (ask) {
      const vendor = store.resolveQuoteVendor ? await store.resolveQuoteVendor({
        requestId: ask.requestId,
        quoteId: ask.quoteId
      }) : null;
      if (!vendor || !store.setPendingAction) {
        const inserted2 = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `ask:${event.wamid}`,
          "Open the app chat to ask this vendor."
        );
        if (inserted2) outbox += 1;
        return { outbox };
      }
      await store.setPendingAction(identity.id, "buyer_ask_prompt", {
        requestId: ask.requestId,
        quoteId: ask.quoteId,
        vendorProfileId: vendor.vendorProfileId
      });
      store.log(
        assertLogSafe({
          event: "buyer_ask_question_prompt",
          requestId: ask.requestId,
          quoteId: ask.quoteId
        })
      );
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `ask:${event.wamid}`,
        buildVendorAskTypePrompt()
      );
      if (inserted) outbox += 1;
      return { outbox };
    }
    const replyTo = event.replyId ? RELAY_BUTTON.exec(event.replyId) : null;
    if (replyTo?.[1] && store.setPendingAction && store.relayReply) {
      await store.setPendingAction(identity.id, "relay_reply", { conversationId: replyTo[1] });
      await store.setActiveChat?.({ identityId: identity.id, conversationId: replyTo[1], source: "reply_tap" });
      ctx.conversationId = replyTo[1];
      if (await writeOutbox(store, config, identity, thread.id, `relay-reply:${event.wamid}`, "Type your reply. No phone numbers or payment details.")) outbox += 1;
      return { outbox };
    }
    const pickedChat = event.replyId ? RELAY_PICK.exec(event.replyId) : null;
    if (pickedChat?.[1] && store.relayReply && store.getPendingAction && store.clearPendingAction) {
      const held = await store.getPendingAction(identity.id);
      const heldMedia = held?.kind === "relay_chat_pick" ? heldMediaOf(held.payload.media) : null;
      if (heldMedia && store.chatMediaCheck) {
        await store.clearPendingAction(identity.id);
        const route = await store.chatMediaCheck({ identityId: identity.id, kind: heldMedia.kind, wamid: heldMedia.wamid, contextWamid: null, conversationId: pickedChat[1] });
        if (route.status === "duplicate") return { outbox, quiet: "duplicate" };
        if (route.status === "target") await sendChatMedia(heldMedia, route, `chat-media:${event.wamid}`);
        else if (await writeOutbox(store, config, identity, thread.id, `chat-media:${event.wamid}`, mediaRefusedCopy(heldMedia.kind, "chat_closed"))) outbox += 1;
        return { outbox };
      }
      const heldBody = held?.kind === "relay_chat_pick" && typeof held.payload.body === "string" ? held.payload.body : null;
      if (!heldBody) {
        if (await writeOutbox(store, config, identity, thread.id, `relay-pick-expired:${event.wamid}`, PICK_EXPIRED_COPY)) outbox += 1;
        return { outbox };
      }
      await store.clearPendingAction(identity.id);
      const picked = await store.relayReply({ identityId: identity.id, body: heldBody, conversationId: pickedChat[1] });
      if (picked.role === "vendor") await enterVendorMode();
      ctx.conversationId = picked.conversationId ?? pickedChat[1];
      ctx.outcome = picked.status === "sent" ? "routed" : picked.status === "refused" ? "refused" : "failed";
      await confirmSent(`relay-pick-send:${event.wamid}`, relayResultReply(picked, await partyFor(picked.conversationId, picked.role === "vendor" ? "buyer" : "vendor")), sentId(picked), picked.delivery, picked.undo);
      return { outbox };
    }
    const leadAction = event.replyId ? parseLeadActionButtonReply(event.replyId) : null;
    if (leadAction?.action === "decline" && leadAction.leadId && store.declineLead) {
      await enterVendorMode();
      const { status } = await store.declineLead({ identityId: identity.id, leadId: leadAction.leadId });
      const body = status === "declined" ? "Declined. We will not ask you about this request again." : status === "closed" ? "That request is no longer open." : "Could not decline it. Try again in the app.";
      if (await writeOutbox(store, config, identity, thread.id, `lead-decline:${event.wamid}`, body)) outbox += 1;
      return { outbox };
    }
    const leadAsk = event.replyId ? parseLeadAskButtonReply(event.replyId) : null;
    if (leadAsk && store.setPendingAction) {
      await enterVendorMode();
      const lead = store.resolveLeadContext ? await store.resolveLeadContext({
        leadId: leadAsk.leadId,
        identityId: identity.id
      }) : null;
      await store.setPendingAction(identity.id, "vendor_ask_prompt", {
        leadId: lead?.leadId ?? leadAsk.leadId,
        requestId: lead?.requestId ?? null,
        vendorProfileId: lead?.vendorProfileId ?? null
      });
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `lead-ask:${event.wamid}`,
        buildVendorAskTypePrompt()
      );
      if (inserted) outbox += 1;
      store.log(
        assertLogSafe({
          event: "vendor_lead_ask_prompt",
          leadId: lead?.leadId ?? leadAsk.leadId
        })
      );
      return { outbox };
    }
    const leadPick = event.replyId ? parseLeadPickButtonReply(event.replyId) : null;
    if (leadPick) {
      await enterVendorMode();
      const lead = store.resolveLeadContext ? await store.resolveLeadContext({
        leadId: leadPick.leadId,
        identityId: identity.id
      }) : null;
      if (lead) {
        const prior = store.getPendingAction != null ? await store.getPendingAction(identity.id) : null;
        const pendingBody = prior?.kind === "vendor_lead_pick" && typeof prior.payload.pendingBody === "string" ? prior.payload.pendingBody : null;
        if (pendingBody && store.relayAskMessage && store.clearPendingAction) {
          const relayed = await store.relayAskMessage({
            requestId: lead.requestId,
            vendorProfileId: lead.vendorProfileId,
            body: pendingBody,
            senderRole: "vendor"
          });
          await store.clearPendingAction(identity.id);
          const body = relayed.ok ? sentLine(await partyFor(relayed.conversationId, "buyer"), await titleFor(relayed.conversationId), Boolean(relayed.filtered) || await wasHidden(pendingBody, relayed.conversationId)) : relayFailureReply(relayed, "Could not send. Try again in the app.");
          await confirmSent(`lead-pick-send:${event.wamid}`, body, relayed.ok ? relayed.messageId : void 0, void 0, relayed.ok ? relayed.undo : void 0);
          return { outbox };
        }
        if (store.setPendingAction) {
          await store.setPendingAction(identity.id, "vendor_ask_prompt", {
            leadId: lead.leadId,
            requestId: lead.requestId,
            vendorProfileId: lead.vendorProfileId
          });
          const inserted = await writeOutbox(
            store,
            config,
            identity,
            thread.id,
            `lead-pick:${event.wamid}`,
            buildVendorAskTypePrompt()
          );
          if (inserted) outbox += 1;
          return { outbox };
        }
      }
    }
    const inboundText = (event.text ?? "").trim();
    let pending = store.getPendingAction && inboundText ? await store.getPendingAction(identity.id) : null;
    if (pending && (pending.kind === "relay_reply" || pending.kind === "relay_chat_pick") && store.clearPendingAction) {
      if (keyword || pending.kind === "relay_chat_pick" && !event.replyId) {
        await store.clearPendingAction(identity.id);
        pending = null;
      }
    }
    if (pending?.kind === "assist_edit_prompt" && store.resolveAssistSuggestion && store.clearPendingAction) {
      const suggestionId = String(pending.payload.suggestionId ?? "");
      if (suggestionId) {
        const resolved = await store.resolveAssistSuggestion({
          suggestionId,
          action: "edit",
          editedBody: inboundText
        });
        await store.clearPendingAction(identity.id);
        const body = resolved.ok ? "Sent your edited reply as AskAlert assistant." : resolved.message ?? resolved.error ?? "Could not send that edit.";
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `assist-edit-send:${event.wamid}`,
          body
        );
        if (inserted) outbox += 1;
        return { outbox };
      }
    }
    if (pending?.kind === "relay_reply" && store.relayReply && store.clearPendingAction) {
      const result = await store.relayReply({
        identityId: identity.id,
        body: inboundText,
        conversationId: String(pending.payload.conversationId ?? "")
      });
      await store.clearPendingAction(identity.id);
      if (result.role === "vendor") await enterVendorMode();
      ctx.conversationId = result.conversationId ?? (String(pending.payload.conversationId ?? "") || null);
      ctx.outcome = result.status === "sent" ? "routed" : result.status === "refused" ? "refused" : "failed";
      await confirmSent(`relay-reply-send:${event.wamid}`, relayResultReply(result, await partyFor(result.conversationId, result.role === "vendor" ? "buyer" : "vendor")), sentId(result), result.delivery, result.undo);
      return { outbox };
    }
    if (pending && store.relayAskMessage && store.clearPendingAction) {
      if (pending.kind === "buyer_ask_prompt") {
        const requestId = String(pending.payload.requestId ?? "");
        const vendorProfileId = String(pending.payload.vendorProfileId ?? "");
        if (requestId && vendorProfileId) {
          const relayed = await store.relayAskMessage({
            requestId,
            vendorProfileId,
            body: inboundText,
            senderRole: "buyer"
          });
          await store.clearPendingAction(identity.id);
          const body = relayed.ok ? sentLine(await partyFor(relayed.conversationId, "vendor"), await titleFor(relayed.conversationId), Boolean(relayed.filtered) || await wasHidden(inboundText, relayed.conversationId)) : relayFailureReply(relayed, "Could not send that question. Try again in the app.");
          await confirmSent(`buyer-ask-send:${event.wamid}`, body, relayed.ok ? relayed.messageId : void 0, void 0, relayed.ok ? relayed.undo : void 0);
          return { outbox };
        }
      }
      if (pending.kind === "vendor_ask_prompt") {
        await enterVendorMode();
        const requestId = pending.payload.requestId ? String(pending.payload.requestId) : null;
        const vendorProfileId = pending.payload.vendorProfileId ? String(pending.payload.vendorProfileId) : null;
        if (requestId && vendorProfileId) {
          const relayed = await store.relayAskMessage({
            requestId,
            vendorProfileId,
            body: inboundText,
            senderRole: "vendor"
          });
          await store.clearPendingAction(identity.id);
          const body = relayed.ok ? sentLine(await partyFor(relayed.conversationId, "buyer"), await titleFor(relayed.conversationId), Boolean(relayed.filtered) || await wasHidden(inboundText, relayed.conversationId)) : relayFailureReply(relayed, "Could not send. Try again in the app.");
          await confirmSent(`vendor-ask-send:${event.wamid}`, body, relayed.ok ? relayed.messageId : void 0, void 0, relayed.ok ? relayed.undo : void 0);
          return { outbox };
        }
        if (store.listOpenVendorLeads) {
          const leads = await store.listOpenVendorLeads(identity.id);
          if (leads.length > 1) {
            if (await store.isRelayRefused?.(inboundText)) {
              await store.clearPendingAction(identity.id);
              if (await writeOutbox(store, config, identity, thread.id, `vendor-ask-refused:${event.wamid}`, MESSAGE_REFUSED_COPY)) outbox += 1;
              return { outbox };
            }
            await store.setPendingAction?.(identity.id, "vendor_lead_pick", {
              pendingBody: await textToHold(inboundText)
            });
            const buttons = leads.slice(0, 3).map((lead, index) => ({
              id: `lead:pick:${lead.leadId}`,
              title: lead.label.slice(0, 20) || `Lead ${index + 1}`
            }));
            const inserted = await store.enqueueOutbox({
              identityId: identity.id,
              threadId: thread.id,
              idempotencyKey: `lead-ambig:${event.wamid}`,
              payload: {
                channel: "whatsapp",
                kind: "interactive_buttons",
                body: "Which lead is this about?",
                buttons
              },
              status: initialOutboxStatus(config, identity.phoneE164)
            });
            if (inserted.inserted) outbox += 1;
            return { outbox };
          }
        }
      }
      if (pending.kind === "vendor_lead_pick" && leadPick) {
      }
    }
    if (keyword === "human" || event.replyId === FIRST_CONTACT_BUTTONS.HUMAN) {
      if (store.setHumanControlled) {
        await store.setHumanControlled(thread.id, true);
      }
      if (store.notifyHumanHandoff) {
        await store.notifyHumanHandoff({ threadId: thread.id, identityId: identity.id });
      }
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `human:${event.wamid}`,
        humanAckBody()
      );
      if (inserted) outbox += 1;
      return { outbox };
    }
    if (thread.humanControlled && store.expireHumanHold && await store.expireHumanHold(thread.id, HUMAN_HOLD_HOURS)) {
      thread.humanControlled = false;
      if (await writeOutbox(store, config, identity, thread.id, `hold-ended:${event.wamid}`, HOLD_ENDED_COPY)) outbox += 1;
    }
    if (thread.humanControlled && (keyword === "menu" || keyword === "restart")) {
      await store.setHumanControlled?.(thread.id, false);
      thread.humanControlled = false;
    }
    let draftClaims = false;
    if (inboundText && !event.replyId && !keyword && identity.identityState !== "vendor_intake") {
      const state = await store.loadConversationState(thread.id);
      const open = state.session;
      if (open && open.step !== "done" && open.step !== "cancelled") {
        const expiryMs = (config.questionExpiryMinutes ?? DEFAULT_QUESTION_EXPIRY_MINUTES) * 6e4;
        const touched = Date.parse(state.updatedAt ?? open.updatedAt);
        const expired = Number.isFinite(touched) && Date.now() - touched > expiryMs;
        const toVendor = Boolean(
          event.contextWamid && store.isVendorMessage && await store.isVendorMessage(identity.id, event.contextWamid)
        );
        draftClaims = !toVendor && !(expired && open.awaitingResumeChoice);
        const word = inboundText.toLowerCase().replace(/[^a-z]/g, "");
        const reoffer = open.awaitingResumeChoice && word !== "continue";
        if (draftClaims && (expired || reoffer) && !thread.humanControlled) {
          const offered = promptContinueRequest(open);
          await store.saveConversationState({
            threadId: thread.id,
            session: offered.session,
            draft: offered.session.draft,
            schemaVersion: state.schemaVersion || 1,
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1e3).toISOString()
          });
          outbox += await enqueueOutboundList(store, config, identity, thread.id, event.wamid, offered.outbound);
          return { outbox };
        }
      }
    }
    let vendorText = false;
    const intakeYields = identity.identityState === "vendor_intake" && store.flowYields ? await store.flowYields(identity.id) : false;
    if (store.relayReply && !fromVoice && !draftClaims && inboundText && !event.replyId && !keyword && (identity.identityState !== "vendor_intake" || intakeYields)) {
      const result = await store.relayReply({ identityId: identity.id, body: inboundText, contextWamid: event.contextWamid ?? null });
      ctx.conversationId = result.conversationId ?? null;
      if (result.status === "ask" && result.options?.length && store.setPendingAction) {
        if (result.role === "vendor" || result.isVendor) await enterVendorMode();
        if (await store.isRelayRefused?.(inboundText)) {
          ctx.outcome = "refused";
          if (await writeOutbox(store, config, identity, thread.id, `relay-ask-refused:${event.wamid}`, MESSAGE_REFUSED_COPY)) outbox += 1;
          return { outbox };
        }
        await askWhichChat(result.options, { body: await textToHold(inboundText) });
        return { outbox };
      }
      if (result.status === "lead" && result.leadId && store.resolveLeadContext && store.relayAskMessage) {
        await enterVendorMode();
        const lead = await store.resolveLeadContext({ leadId: result.leadId, identityId: identity.id });
        const relayed = lead ? await store.relayAskMessage({ requestId: lead.requestId, vendorProfileId: lead.vendorProfileId, body: inboundText, senderRole: "vendor" }) : null;
        const body = !relayed ? "That request is no longer open." : relayed.ok ? sentLine(await partyFor(relayed.conversationId, "buyer"), await titleFor(relayed.conversationId), Boolean(relayed.filtered) || await wasHidden(inboundText, relayed.conversationId)) : relayFailureReply(relayed, "Could not send. Try again in the app.");
        await confirmSent(`lead-swipe:${event.wamid}`, body, relayed?.ok ? relayed.messageId : void 0, void 0, relayed?.ok ? relayed.undo : void 0);
        return { outbox };
      }
      if (result.status !== "none") {
        if (result.role === "vendor") await enterVendorMode();
        ctx.outcome = result.status === "sent" ? "routed" : result.status === "refused" ? "refused" : result.status === "human_controlled" ? "human_handoff" : "failed";
        await confirmSent(`relay-text:${event.wamid}`, relayResultReply(result, await partyFor(result.conversationId, result.role === "vendor" ? "buyer" : "vendor")), sentId(result), result.delivery, result.undo);
        return { outbox };
      }
      vendorText = result.isVendor === true;
    }
    if (thread.humanControlled) {
      store.log(assertLogSafe({ event: "human_controlled_skip", threadId: thread.id }));
      if (await writeOutbox(store, config, identity, thread.id, `human-wait:${event.wamid}`, HUMAN_WAIT_COPY)) outbox += 1;
      return { outbox, quiet: "human_handoff" };
    }
    if (identity.userId && !draftClaims && !event.replyId && !keyword && identity.identityState !== "vendor_intake" && isSimpleGreeting(event.text) && await store.hiOpensWindow?.(identity.id)) {
      if (await writeOutbox(store, config, identity, thread.id, `window:${event.wamid}`, WINDOW_COPY.hiReply, { serviceWindowOnly: true })) outbox += 1;
      return { outbox };
    }
    if (store.routeVendorInbound && !draftClaims && inboundText && !event.replyId && !keyword && identity.userId) {
      const routed = await store.routeVendorInbound({
        identityId: identity.id,
        body: inboundText
      });
      if (routed.status === "ambiguous" && routed.options?.length || routed.status === "attached") {
        await enterVendorMode();
      }
      if (routed.status === "ambiguous" && routed.options?.length) {
        if (await store.isRelayRefused?.(inboundText)) {
          if (await writeOutbox(store, config, identity, thread.id, `vendor-route-refused:${event.wamid}`, MESSAGE_REFUSED_COPY)) outbox += 1;
          return { outbox };
        }
        const buttons = routed.options.slice(0, 3).map((opt, index) => ({
          id: `lead:pick:${opt.lead_id}`,
          title: (opt.label || opt.lead_ref || `Lead ${index + 1}`).slice(0, 20)
        }));
        await store.setPendingAction?.(identity.id, "vendor_lead_pick", {
          pendingBody: await textToHold(inboundText)
        });
        const inserted = await store.enqueueOutbox({
          identityId: identity.id,
          threadId: thread.id,
          idempotencyKey: `vendor-ambig:${event.wamid}`,
          payload: {
            channel: "whatsapp",
            kind: "interactive_buttons",
            body: routed.prompt ?? "Which lead is this about?",
            buttons
          },
          status: initialOutboxStatus(config, identity.phoneE164)
        });
        if (inserted.inserted) outbox += 1;
        return { outbox };
      }
      if (routed.status === "attached") {
        const line = routed.refused ? MESSAGE_REFUSED_COPY : sentLine(await partyFor(routed.conversationId, "buyer"), await titleFor(routed.conversationId), Boolean(routed.filtered) || await wasHidden(inboundText, routed.conversationId));
        await confirmSent(`vendor-route:${event.wamid}`, line, routed.undo ? routed.messageId : void 0, void 0, routed.undo);
        return { outbox };
      }
    }
    const fcConfig = config.firstContactEnabled ? await store.loadFirstContactConfig?.() ?? DEFAULT_FIRST_CONTACT_CONFIG : null;
    if (keyword === "account" || event.replyId === FIRST_CONTACT_BUTTONS.ACCOUNT) {
      if (await writeOutbox(store, config, identity, thread.id, `account:${event.wamid}`, await accountBody(store, config, identity))) outbox += 1;
      return { outbox };
    }
    if (keyword === "menu") {
      if (fcConfig) {
        const menuOut = identity.userId ? buildReturningMenuOutbound(fcConfig, config.siteUrl) : buildWelcomeOutbound(fcConfig, config.siteUrl);
        outbox += await enqueueOutboundList(
          store,
          config,
          identity,
          thread.id,
          event.wamid,
          [menuOut]
        );
        if (!identity.userId && await writeOutbox(store, config, identity, thread.id, `account:${event.wamid}`, await accountBody(store, config, identity))) {
          outbox += 1;
        }
        return { outbox };
      }
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `menu:${event.wamid}`,
        menuBody()
      );
      if (inserted) outbox += 1;
      return { outbox };
    }
    if (fcConfig && (event.replyId === FIRST_CONTACT_BUTTONS.MY_REQUESTS || detectStatusIntent(event.text))) {
      const openReqs = store.listOpenRequestsForIdentity ? await store.listOpenRequestsForIdentity({
        identityId: identity.id,
        userId: identity.userId
      }) : [];
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `status:${event.wamid}`,
        formatOpenRequestsStatus(openReqs, config.siteUrl, fcConfig)
      );
      if (inserted) outbox += 1;
      return { outbox };
    }
    if (vendorText && !(await store.loadConversationState(thread.id)).session) {
      await enterVendorMode();
      if (await writeOutbox(store, config, identity, thread.id, `vendor-nowhere:${event.wamid}`, VENDOR_NOT_SENT_COPY)) outbox += 1;
      return { outbox };
    }
    if (fcConfig && event.replyId === FIRST_CONTACT_BUTTONS.VENDOR) {
      await enterVendorMode();
      if (store.updateIdentityState) {
        await store.updateIdentityState(identity.id, "vendor_intake");
      }
      identity.identityState = "vendor_intake";
      const started = startVendorIntake(fcConfig);
      if (store.saveVendorIntakeDraft) {
        await store.saveVendorIntakeDraft(identity.id, identity.phoneE164, started.draft);
      }
      outbox += await enqueueOutboundList(
        store,
        config,
        identity,
        thread.id,
        event.wamid,
        [started.outbound]
      );
      return { outbox };
    }
    if (fcConfig && identity.identityState === "vendor_intake" && event.replyId !== FIRST_CONTACT_BUTTONS.MAKE_REQUEST) {
      await enterVendorMode();
      const existingDraft = await store.loadVendorIntakeDraft?.(identity.id) ?? startVendorIntake(fcConfig).draft;
      const stepRes = advanceVendorIntake(existingDraft, {
        replyId: event.replyId,
        text: event.text
      });
      const savedDraft = store.saveVendorIntakeDraft ? await store.saveVendorIntakeDraft(identity.id, identity.phoneE164, stepRes.draft) : stepRes.draft;
      if (stepRes.completed) {
        const claim = store.createClaimToken ? await store.createClaimToken({
          identityId: identity.id,
          purpose: "vendor_onboarding",
          vendorDraftId: savedDraft.id ?? null
        }) : null;
        const cleanSite = config.siteUrl.replace(/\/$/, "");
        const claimUrl = claim ? `${cleanSite}/auth/claim/?token=${encodeURIComponent(claim.token)}` : `${cleanSite}/vendor/onboarding/`;
        const body = interpolateTemplate(fcConfig.texts.vendor_complete_body, {
          site_url: cleanSite,
          claim_url: claimUrl
        });
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `vendor-done:${event.wamid}`,
          body
        );
        if (inserted) outbox += 1;
        return { outbox };
      }
      if (stepRes.outbound) {
        outbox += await enqueueOutboundList(
          store,
          config,
          identity,
          thread.id,
          event.wamid,
          [stepRes.outbound]
        );
      }
      return { outbox };
    }
    if (fcConfig) {
      const state = identity.identityState ?? (identity.userId ? "linked" : "prospect");
      const tappedMakeRequest = event.replyId === FIRST_CONTACT_BUTTONS.MAKE_REQUEST;
      if (tappedMakeRequest) {
        if (!identity.userId && store.updateIdentityState) {
          await store.updateIdentityState(identity.id, "buyer_capture");
          identity.identityState = "buyer_capture";
        }
      } else if (state === "prospect" && !identity.userId && !draftClaims) {
        const parsedHint = event.text ? parseFreeTextRequest(event.text) : null;
        const looksLikeDirectRequest = Boolean(parsedHint?.draftPatch.categorySlug) && !isSimpleGreeting(event.text);
        if (!looksLikeDirectRequest) {
          outbox += await enqueueOutboundList(
            store,
            config,
            identity,
            thread.id,
            event.wamid,
            [buildWelcomeOutbound(fcConfig, config.siteUrl)]
          );
          return { outbox };
        }
        if (store.updateIdentityState) {
          await store.updateIdentityState(identity.id, "buyer_capture");
          identity.identityState = "buyer_capture";
        }
      } else if (identity.userId && isSimpleGreeting(event.text)) {
        const existingConv = await store.loadConversationState(thread.id);
        if (!existingConv.session || existingConv.session.step === "done") {
          outbox += await enqueueOutboundList(
            store,
            config,
            identity,
            thread.id,
            event.wamid,
            [buildReturningMenuOutbound(fcConfig, config.siteUrl)]
          );
          return { outbox };
        }
      }
    }
    if (skipCaptureForMedia) {
      if (voiceConfirm) {
        const inserted = await writeOutbox(
          store,
          config,
          identity,
          thread.id,
          `media-confirm:${event.wamid}`,
          voiceConfirm
        );
        if (inserted) outbox += 1;
      }
      return { outbox };
    }
    const planState = await store.loadPlanState(identity.userId);
    const gate = decideEntitlementGate({
      config,
      planState,
      pilotOverride: identity.pilotCaptureOverride,
      linkOutSentAt: identity.linkOutSentAt,
      freeRequestsUsed: identity.freeRequestsUsed,
      newUserFreeRequests: fcConfig?.newUserFreeRequests,
      referralCredits: identity.referralCredits,
      linkOutBodyTemplate: fcConfig?.texts.link_out_body,
      linkedAccount: Boolean(identity.userId)
    });
    if (gate.action === "silent") {
      return { outbox };
    }
    if (gate.action === "link_out") {
      const inserted = await writeOutbox(
        store,
        config,
        identity,
        thread.id,
        `linkout:${identity.id}:${inboundAt.slice(0, 13)}`,
        gate.body
      );
      if (inserted) {
        outbox += 1;
        await store.markLinkOutSent(identity.id, inboundAt);
      }
      return { outbox };
    }
    const existing = await store.loadConversationState(thread.id);
    let sessionBase = existing.session;
    if (keyword === "restart") {
      const started = startCapture();
      const expiresAt2 = new Date(Date.now() + 7 * 24 * 60 * 60 * 1e3).toISOString();
      await store.saveConversationState({
        threadId: thread.id,
        session: started.session,
        draft: started.session.draft,
        schemaVersion: existing.schemaVersion || 1,
        expiresAt: expiresAt2
      });
      outbox += await enqueueOutboundList(
        store,
        config,
        identity,
        thread.id,
        event.wamid,
        started.outbound
      );
      return { outbox };
    }
    if (keyword === "cancel" && sessionBase) {
      const cancelled = advanceCapture(sessionBase, { kind: "cancel" });
      const expiresAt2 = new Date(Date.now() + 7 * 24 * 60 * 60 * 1e3).toISOString();
      await store.saveConversationState({
        threadId: thread.id,
        session: cancelled.session,
        draft: cancelled.session.draft,
        schemaVersion: existing.schemaVersion || 1,
        expiresAt: expiresAt2
      });
      outbox += await enqueueOutboundList(
        store,
        config,
        identity,
        thread.id,
        event.wamid,
        cancelled.outbound
      );
      return { outbox };
    }
    const rowAgeMs = existing.updatedAt ? Date.now() - Date.parse(existing.updatedAt) : 0;
    if (sessionBase && (isSessionStale(sessionBase) || rowAgeMs > 24 * 60 * 60 * 1e3)) {
      store.log(assertLogSafe({ event: "draft_expired", threadId: thread.id }));
      sessionBase = null;
    }
    if (sessionBase?.awaitingResumeChoice && inboundText.toLowerCase().replace(/[^a-z]/g, "") === "continue" && !event.replyId) {
      const resumed = advanceCapture(
        sessionBase,
        { kind: "tap", id: encodeReplyId(sessionBase.replyVersion, "session:resume") },
        { modes: await modesFor(identity) }
      );
      await store.saveConversationState({
        threadId: thread.id,
        session: resumed.session,
        draft: resumed.session.draft,
        schemaVersion: existing.schemaVersion || 1,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1e3).toISOString()
      });
      outbox += await enqueueOutboundList(store, config, identity, thread.id, event.wamid, resumed.outbound);
      return { outbox };
    }
    if (sessionBase && !sessionBase.awaitingResumeChoice && inboundText && !event.replyId && !keyword && sessionBase.step === "confirm") {
      const word = inboundText.toLowerCase().replace(/[^a-z]/g, "");
      if (word === "continue") {
        const resume = promptResumeOrRestart(sessionBase);
        const resumed = advanceCapture(
          resume.session,
          { kind: "tap", id: encodeReplyId(resume.session.replyVersion, "session:resume") },
          { modes: await modesFor(identity) }
        );
        await store.saveConversationState({
          threadId: thread.id,
          session: resumed.session,
          draft: resumed.session.draft,
          schemaVersion: existing.schemaVersion || 1,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1e3).toISOString()
        });
        outbox += await enqueueOutboundList(store, config, identity, thread.id, event.wamid, resumed.outbound);
        return { outbox };
      }
      if (word !== "submit" && word !== "confirm" && word !== "edit") {
        if (await writeOutbox(store, config, identity, thread.id, `draft-open:${event.wamid}`, DRAFT_OPEN_COPY)) outbox += 1;
        return { outbox };
      }
    }
    let captureInbound = event.replyId === FIRST_CONTACT_BUTTONS.MAKE_REQUEST ? null : inboundEventToCapture(captureEvent);
    if (sessionBase?.step === "done" && sessionBase.savedRequestId && (event.replyId?.endsWith(":confirm:edit") || !event.replyId && inboundText.toLowerCase() === "edit")) {
      captureInbound = { kind: "edit" };
    }
    if (captureInbound?.kind === "text" && claude) {
      const enriched = await parseFreeTextWithOptionalClaude(captureInbound.text, claude);
      if (enriched.notes.includes("claude_enriched") && sessionBase) {
        sessionBase = {
          ...sessionBase,
          draft: { ...sessionBase.draft, ...enriched.draftPatch },
          gaps: [...sessionBase.gaps, ...enriched.gaps]
        };
      } else if (enriched.notes.includes("claude_enriched") && !sessionBase) {
        const started = startCapture();
        sessionBase = {
          ...started.session,
          draft: { ...started.session.draft, ...enriched.draftPatch },
          gaps: [...started.session.gaps, ...enriched.gaps]
        };
      }
    }
    let session;
    let outbound;
    let draft = null;
    let completed = false;
    let requestSaved = false;
    if (!sessionBase) {
      const started = startCapture();
      session = started.session;
      outbound = started.outbound;
      if (captureInbound) {
        const advanced = advanceCapture(session, captureInbound, { modes: await modesFor(identity) });
        session = advanced.session;
        outbound = [...outbound, ...advanced.outbound];
        draft = advanced.extracted ?? advanced.session.draft;
        completed = advanced.completed;
      }
    } else if (captureInbound) {
      const advanced = advanceCapture(sessionBase, captureInbound, { modes: await modesFor(identity) });
      session = advanced.session;
      outbound = advanced.outbound;
      draft = advanced.extracted ?? advanced.session.draft;
      completed = advanced.completed;
    } else {
      session = sessionBase;
      outbound = [
        {
          channel: "whatsapp",
          kind: "text",
          body: "Please send a text reply, or tap a button."
        }
      ];
    }
    if (completed && draft && store.createRequestFromCapture) {
      const created2 = await store.createRequestFromCapture({
        draft,
        whatsappBuyerId: buyerId,
        whatsappIdentityId: identity.id,
        buyerUserId: identity.userId,
        threadId: thread.id,
        savedRequestId: session.savedRequestId ?? null
      });
      if (!created2.ok) {
        const site = config.siteUrl.replace(/\/$/, "");
        const code = created2.code;
        let body = "I could not save that request just now. Please try Submit again in a moment, or type Edit to change the details.";
        if (code === "plan_limit_reached") {
          body = identity.userId ? `You've used your Free plan requests for this month. To upgrade, see the plans: ${site}/app/plan/` : `You've used your free WhatsApp asks. Create your account to keep going: ${site}/auth/sign-up/`;
        } else if (code === "date_in_past") {
          body = "That date is in the past. Type Edit and choose today or a later date.";
        } else if (code === "feature_paused") {
          body = "New requests are paused on your account. Open Account in the AskAlert app to see until when, and to ask us to look again.";
        } else if (code === "incomplete_draft") {
          body = "I still need a few details before I can save this. Type Edit to review.";
        }
        outbound = [{ channel: "whatsapp", kind: "text", body }];
      } else if (created2.needsClarification) {
        const request = created2.request;
        if (request.id && media?.linkPhotos) {
          await media.linkPhotos(thread.id, request.id);
        }
        const asked = resumeAtGap({ ...session, savedRequestId: request.id || session.savedRequestId });
        session = asked.session;
        draft = asked.session.draft;
        outbound = [];
        if (created2.waiting) {
          outbound.push({ channel: "whatsapp", kind: "text", body: await waitingBody(store, config, identity, request.requestRef) });
        }
        outbound.push({ channel: "whatsapp", kind: "text", body: "To find the right vendors, I need one more detail." }, asked.message);
      } else if (created2.waiting) {
        const request = created2.request;
        if (media?.linkPhotos) {
          await media.linkPhotos(thread.id, request.id);
        }
        outbound = [{ channel: "whatsapp", kind: "text", body: await waitingBody(store, config, identity, request.requestRef) }];
        requestSaved = true;
        session = { ...session, step: "done", draft, savedRequestId: request.id };
      } else {
        const request = created2.request;
        if (media?.linkPhotos) {
          await media.linkPhotos(thread.id, request.id);
        }
        let confirmBody = confirmationMessage({
          requestRef: request.requestRef,
          summary: request.summary,
          summaryLines: formatDraftSummaryLines(draft),
          siteUrl: config.siteUrl
        });
        if (fcConfig && !identity.userId && store.createClaimToken) {
          const claim = await store.createClaimToken({
            identityId: identity.id,
            purpose: "buyer_claim"
          });
          if (claim) {
            const cleanSite = config.siteUrl.replace(/\/$/, "");
            const claimUrl = `${cleanSite}/auth/claim/?token=${encodeURIComponent(claim.token)}`;
            const offer = interpolateTemplate(fcConfig.texts.claim_offer_body, {
              site_url: cleanSite,
              claim_url: claimUrl
            });
            confirmBody = `${confirmBody}

${offer}`;
          }
        }
        outbound = [
          {
            channel: "whatsapp",
            kind: "text",
            body: confirmBody
          }
        ];
        requestSaved = true;
        session = {
          ...session,
          step: "done",
          draft
        };
      }
    }
    if (session.gaps.length > 0 && store.persistCatalogGaps) {
      await store.persistCatalogGaps({ gaps: session.gaps, identityId: identity.id });
    }
    if (voiceConfirm) {
      outbound = [
        { channel: "whatsapp", kind: "text", body: voiceConfirm },
        ...outbound
      ];
    }
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1e3).toISOString();
    await store.saveConversationState({
      threadId: thread.id,
      session,
      draft: draft ?? session.draft,
      schemaVersion: existing.schemaVersion || 1,
      expiresAt
    });
    outbox += await enqueueOutboundList(
      store,
      config,
      identity,
      thread.id,
      event.wamid,
      outbound
    );
    if (requestSaved && store.channelInvite && initialOutboxStatus(config, identity.phoneE164) === "queued") {
      const invite = await store.channelInvite(identity.id);
      if (invite && await writeOutbox(store, config, identity, thread.id, `channel-invite:${identity.id}`, invite)) outbox += 1;
    }
    store.log(
      assertLogSafe({
        event: "inbound_processed",
        kind: event.kind,
        identity: phoneLogToken(phoneE164),
        wamid: event.wamid,
        outbox,
        completed
      })
    );
    return { outbox };
  } finally {
    if (store.unlockIdentity) {
      await store.unlockIdentity(identity.id);
    }
  }
}
async function processWhatsAppWebhookJob(input) {
  const { config, payload, eventIds, store } = input;
  const parsed = parseWhatsAppWebhook(payload, config.phoneNumberId);
  if (!parsed.ok) {
    await store.markWebhookProcessed(eventIds, parsed.errorCode);
    return {
      ok: false,
      errorCode: parsed.errorCode,
      inboundProcessed: 0,
      statusesProcessed: 0,
      outboxWritten: 0,
      deadLetter: true
    };
  }
  if (parsed.ignoredPhoneNumberId) {
    await store.markWebhookProcessed(eventIds);
    store.log(assertLogSafe({ event: "ignored_phone_number_id" }));
    return {
      ok: true,
      inboundProcessed: 0,
      statusesProcessed: 0,
      outboxWritten: 0
    };
  }
  let outboxWritten = 0;
  let inboundProcessed = 0;
  let statusesProcessed = 0;
  for (const status of parsed.statuses) {
    const result = await store.recordStatusEvent(status);
    if (result.inserted) statusesProcessed += 1;
  }
  let retryCode = null;
  let refusedAny = false;
  for (const event of parsed.inbound) {
    const result = await processInboundEvent(event, config, store, input.claude, input.media);
    inboundProcessed += 1;
    outboxWritten += result.outbox;
    if (result.retry) retryCode = result.errorCode ?? "stt_upstream";
    if (result.refused || result.clearPayload || detectPlugJoin(event.text)) refusedAny = true;
  }
  if (retryCode) {
    return {
      ok: false,
      errorCode: retryCode,
      inboundProcessed,
      statusesProcessed,
      outboxWritten
    };
  }
  await store.markWebhookProcessed(eventIds);
  if (refusedAny) await store.clearWebhookPayloads?.(eventIds);
  return {
    ok: true,
    inboundProcessed,
    statusesProcessed,
    outboxWritten
  };
}

// packages/whatsapp-inbound/src/types.ts
var inboundKindSchema = external_exports.enum([
  "text",
  "interactive_button",
  "interactive_list",
  "flow_reply",
  "image",
  "audio",
  "document",
  "video",
  "location",
  "reaction",
  "unsupported"
]);
var WHATSAPP_OPTIN_WORDING_VERSION = "wa_optin_v1";
var replyModeSchema = external_exports.enum(["off", "shadow", "allowlist", "live"]);
export {
  DEFAULT_MEDIA_CONFIG,
  WHATSAPP_OPTIN_WORDING_VERSION,
  allowlistKeys,
  assertLogSafe,
  buildCreateRequestRow,
  checkChatMedia,
  confirmationMessage,
  createHttpTranscriptionProvider,
  createNullImageInspector,
  createStubTranscriptionProvider,
  createStubVirusScan,
  detectCommandKeyword,
  getActiveCatalogVersion,
  getActiveGeoVersion,
  ingestInboundMedia,
  openWhatsAppUserId,
  parseAllowlist,
  parseReplyMode,
  processWhatsAppWebhookJob,
  quantityPhrase,
  receiveChatMedia,
  safeOutboundFilename,
  syncPublishedCatalog,
  syncServiceSwitches,
  transcribeChatVoice,
  uploadWhatsAppMedia
};
