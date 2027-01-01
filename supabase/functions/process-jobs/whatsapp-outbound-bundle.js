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
        const base2 = this._def.schema._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (!isValid(base2))
          return INVALID;
        const result = effect.transform(base2.value, checkCtx);
        if (result instanceof Promise) {
          throw new Error(`Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.`);
        }
        return { status: status.value, value: result };
      } else {
        return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((base2) => {
          if (!isValid(base2))
            return INVALID;
          return Promise.resolve(effect.transform(base2.value, checkCtx)).then((result) => ({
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
var DEFAULT_QUIET_HOURS = {
  startHour: 21,
  endHour: 7
};

// packages/core/dist/notification-router.js
var ESCALATION_DELAY_MINUTES = {
  critical: 5,
  high: 30,
  normal: 120,
  low: 24 * 60
};
function clockParts(now, timeZone) {
  if (!timeZone) {
    return { hour: now.getHours(), minute: now.getMinutes() };
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(now);
  const read = (type) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  return { hour: read("hour"), minute: read("minute") };
}
function isWithinQuietHours(quietHours, now = /* @__PURE__ */ new Date(), timeZone) {
  const { hour } = clockParts(now, timeZone);
  const { startHour, endHour } = quietHours;
  if (startHour === endHour) {
    return false;
  }
  if (startHour > endHour) {
    return hour >= startHour || hour < endHour;
  }
  return hour >= startHour && hour < endHour;
}

// packages/core/dist/quiet-hours-gate.js
function isHeldByQuietHours(input) {
  if (input.switches?.[input.channel] === false)
    return false;
  if (input.exempt === true)
    return false;
  const start = Number(input.quietHours?.startHour);
  const end = Number(input.quietHours?.endHour);
  const hours = Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= 23 && end >= 0 && end <= 23 ? { startHour: start, endHour: end } : DEFAULT_QUIET_HOURS;
  return isWithinQuietHours(hours, input.now ?? /* @__PURE__ */ new Date(), "Africa/Lagos");
}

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
function buildWhatsAppQuoteCard(input) {
  const top = input.options.slice(0, 3);
  const lines = top.map((opt, index) => {
    const rating = opt.rating != null ? ` \xB7 ${opt.rating.toFixed(1)}\u2605` : "";
    const slot = opt.slotLabel ? ` \xB7 ${opt.slotLabel}` : "";
    return `${index + 1}. ${opt.vendorFirstName} \u2014 ${input.formatMoney(opt.amountMinor, opt.currency)}${rating}${slot}`;
  });
  const body = [
    "Your top options:",
    ...lines,
    "",
    `See all: ${input.compareUrl}`
  ].join("\n");
  const stamp = input.sentAtMs != null ? Math.floor(input.sentAtMs / 1e3) : null;
  const buttons = top.map((opt, index) => ({
    id: stamp != null && opt.quoteId ? `bf:choose:${input.requestId}:${index + 1}:${opt.quoteId}:${stamp}` : `bf:choose:${input.requestId}:${index + 1}`,
    title: `Choose ${index + 1}`
  }));
  return {
    body,
    buttons,
    compareUrl: input.compareUrl,
    quoteIds: top.map((opt) => opt.quoteId)
  };
}
function parseAskQuestionButtonReply(replyId) {
  const match = /^bf:ask:([0-9a-f-]{36}):([0-9a-f-]{36})$/i.exec(replyId.trim());
  if (!match) {
    return null;
  }
  return { requestId: match[1], quoteId: match[2] };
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

// packages/core/dist/display-label.js
var ACRONYMS = [
  [/\bAc\b/g, "AC"],
  [/\bTv\b/g, "TV"],
  [/\bCctv\b/g, "CCTV"],
  [/\bDstv\b/g, "DSTV"]
];
function fixAcronyms(text) {
  let out = text;
  for (const [pattern, replacement] of ACRONYMS)
    out = out.replace(pattern, replacement);
  return out;
}

// packages/core/dist/staged-copy.js
var NEUTRAL_COPY = {
  footerTagline: "Lagos, Nigeria \xB7 Verified vendors \xB7 Pay on AskAlert",
  heroChip: "Lagos \xB7 Verified vendors \xB7 Pay on AskAlert",
  trustTitle: "Paid on AskAlert",
  trustBody: "Pay on AskAlert so what was agreed and what was paid is on record.",
  payCardLine: "Paid on AskAlert.",
  payBadge: "Paid on AskAlert",
  freeAnswer: "Yes for buyers to ask. Vendors can join free. Any fees show before you pay.",
  storySlideBody: "Your money, your rules \u2014 paid on AskAlert.",
  storySlideAlt: "Booking confirmed and paid on AskAlert",
  adminSlideBody: "Keep Lagos quality high with clear checks on every vendor.",
  heroFloatBadge: "Paid on AskAlert",
  controlHeadline: "You stay in control.",
  controlBody: "Compare offers and choose when you are ready to book.",
  controlAlt: "Buyer reviewing offers",
  heroSubline: "Describe the job once. Verified vendors reply, you compare offers side by side, and you pick the one you like."
};

// packages/core/dist/booking-copy.js
function dueDay(iso) {
  return new Date(iso).toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: "Africa/Lagos" });
}
var money = (minor) => {
  const value = minor ?? 0;
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: value % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  }).format(value / 100);
};
var RENT_NOTICE = "Do not pay rent or deposits before viewing. AskAlert does not collect them.";
function visitWhen(iso) {
  if (!iso)
    return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()))
    return "";
  return d.toLocaleString("en-NG", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Lagos"
  });
}
function autoConfirmIn(plan) {
  if (!plan.auto_confirm_at || plan.auto_confirm_hours_left == null)
    return "";
  const hours = plan.auto_confirm_hours_left;
  return hours <= 0 ? " very soon" : ` (auto-confirms in ${hours}h)`;
}
function actionCopy(plan, action, wording = NEUTRAL_COPY) {
  const amount = action.amount_minor;
  const fee = money(plan.inspection_fee_minor);
  const credit = plan.credited_fee_minor ?? 0;
  switch (action.key) {
    case "pay_inspection_fee":
      if (plan.viewing) {
        const price = money(amount ?? plan.inspection_fee_minor);
        return { title: `Pay viewing fee ${price}`, body: `This fee is for the viewing only. ${RENT_NOTICE}`, button: `Pay viewing fee ${price}` };
      }
      return {
        title: `Pay inspection fee ${money(amount ?? plan.inspection_fee_minor)}`,
        body: "Credited to the job if you hire this vendor. If the vendor does not show up or send a job price, our team checks and refunds it when due.",
        button: `Pay inspection fee ${money(amount ?? plan.inspection_fee_minor)}`
      };
    case "pay_balance":
      return {
        title: `Pay job balance ${money(amount)}`,
        body: credit > 0 ? `Your ${money(credit)} inspection fee is already credited.` : "This is the rest of the job price.",
        button: `Pay ${money(amount)}`
      };
    case "pay_service":
      return {
        title: `Pay ${money(amount)}`,
        body: credit > 0 ? `Your ${money(credit)} inspection fee is already credited.` : wording.payCardLine,
        button: `Pay ${money(amount)}`
      };
    case "pay_change_order":
      return { title: `Pay for extra work ${money(amount)}`, body: "You approved this extra work.", button: `Pay ${money(amount)}` };
    case "waiting_for_inspection_fee":
      return { title: "Waiting for the inspection fee", body: "The visit is confirmed once the buyer pays the fee." };
    case "waiting_for_payment":
    case "waiting_for_balance_payment":
      return { title: "Waiting for payment", body: "You start once the buyer has paid." };
    case "waiting_for_job_price":
      return {
        title: "The vendor confirmed the inspection is done",
        body: plan.job_price_due_at ? `Waiting for their job price. It is due by ${dueDay(plan.job_price_due_at)}. You get a message as soon as it is ready.` : "Waiting for their job price. You get a message as soon as it is ready."
      };
    case "waiting_for_buyer_job_price_response":
      return { title: "Waiting for the buyer", body: "The buyer is looking at your job price." };
    case "waiting_for_service":
      return plan.job_started_at ? { title: "The vendor has started the job", body: "The time on the job is shown below." } : { title: "The vendor is on it", body: "Your service date and chat are below." };
    case "waiting_for_buyer_confirmation":
      return { title: "Waiting for the buyer to confirm", body: `Your payout follows once the job is confirmed${autoConfirmIn(plan)}.` };
    case "waiting_for_counter_response":
      return { title: "Waiting for the vendor to answer your offer", body: "You will be told as soon as they answer." };
    case "waiting_for_skip_response":
      return { title: "Waiting for the other side", body: "You asked to skip the inspection. They answer next." };
    case "waiting_for_fixed_price":
      return { title: "Waiting for a fixed price", body: "Both sides agreed to skip the inspection. The vendor sends a fixed price next." };
    case "waiting_for_fixed_price_response":
      return { title: "Waiting for the buyer", body: "The buyer is looking at your fixed price." };
    case "respond_skip_request":
      return plan.caller_role === "vendor" ? { title: "The buyer would like to skip the inspection", body: "Send a fixed price, or keep the inspection." } : { title: "The vendor can quote without a visit", body: "Agree and ask for a fixed price, or keep the inspection." };
    case "respond_fixed_price":
      return { title: `Fixed price: pay ${money(amount)}`, body: credit > 0 ? `Your ${money(credit)} fee is credited.` : "No inspection needed." };
    case "send_fixed_price":
      return { title: "Send a fixed price", body: "The buyer agreed to skip the inspection. Say what the price includes.", button: "Send fixed price" };
    case "mark_visit_done":
      return { title: "Mark the visit done", body: "The buyer pays the fee; the address is visible to you now.", button: "Mark visit done" };
    case "price_overdue_vendor":
      return { title: "Your job price is overdue", body: "Our team is reviewing this booking. Your payout is paused until they decide." };
    case "revise_job_quote":
      return plan.job_quote?.status === "changes_requested" ? { title: "The buyer asked for changes", body: "Read what they asked for below, then edit your price.", button: "Edit price" } : { title: "Waiting for the buyer", body: "The buyer is looking at your job price. You can still edit it.", button: "Edit price" };
    case "send_job_price":
    case "send_job_price_form":
      return { title: "Send the job price", body: "Say what is included. The buyer sees their fee credit.", button: "Send job price" };
    case "accept_job_price":
      return {
        title: `Accept and pay ${money(amount ?? plan.balance_minor)}`,
        body: credit > 0 ? `The vendor quotes ${money(plan.job_price_minor)}. Your ${money(credit)} inspection fee is credited, so you pay ${money(plan.balance_minor)}.` : `The vendor quotes ${money(plan.job_price_minor)}.`,
        button: `Accept and pay ${money(amount ?? plan.balance_minor)}`
      };
    case "respond_to_job_counter":
      return {
        title: `The buyer offers ${money(plan.job_counter_minor)}`,
        body: `Your job price was ${money(plan.job_price_minor)}. Accept the offer or keep your price.`
      };
    case "start_job":
      return { title: "Start the job", body: "The buyer has paid.", button: "Start job" };
    case "vendor_in_service":
      return plan.job_started_at ? { title: "Job in progress", body: "Mark it done when the work is finished." } : { title: "Ready to start", body: "Tap Start job when you begin. The time on the job is counted from then." };
    case "mark_job_done":
      return { title: "Mark the job done", body: "The buyer confirms, then your payout follows.", button: "Mark done" };
    case "raise_extra_work":
      return { title: "Raise extra work", body: "Ask for more money only for work that was not in the price.", button: "Raise extra work" };
    case "extra_work_pending":
      return { title: "Extra work is waiting for an answer", body: "You can mark the job done after it is answered." };
    case "respond_change_request": {
      const open = plan.change_requests.find((c) => c.status === "requested");
      return {
        title: `Extra work ${money(open?.amount_minor)}`,
        body: open?.reason ? `Reason: ${open.reason}` : "The vendor asks for more for work that was not in the price."
      };
    }
    case "confirm_or_dispute":
      return { title: "Is the job done?", body: `We confirm for you automatically unless you report an issue${autoConfirmIn(plan)}.` };
    case "confirm_job_done":
      return { title: "Confirm job done", body: "Only confirm when you are happy with the work.", button: "Confirm job done" };
    case "mark_viewing_done":
      return { title: "Mark the viewing done", body: "The buyer then confirms it. Your share is paid after our team reviews it.", button: "Mark viewing done" };
    case "waiting_for_viewing_result":
      return { title: "Waiting for the buyer", body: "The buyer confirms the viewing. Your share is paid after our team reviews it." };
    case "confirm_viewing":
      return { title: "How did the viewing go?", body: `One tap tells us. ${RENT_NOTICE}`, button: "I viewed the property" };
    case "viewing_not_happened":
      return { title: "The viewing did not happen", body: "Our team checks the check-in record.", button: "The viewing did not happen" };
    case "rate_vendor":
      if (plan.viewing)
        return { title: "Rate the agent", body: "Your rating helps other buyers.", button: "Rate" };
      return { title: "Rate the vendor", body: "Your rating helps other buyers.", button: "Rate" };
    case "payout_status":
      return { title: "Job complete", body: "Your payout and receipt are on the way." };
    case "set_visit_time":
      return { title: "Set the visit time", body: "Pick the date and time you will be there. The buyer is told, and reminders follow it.", button: "Set visit time" };
    case "waiting_for_visit":
      return {
        title: action.visit_at ? `Visit: ${visitWhen(action.visit_at)}` : "Waiting for the vendor to set the visit time",
        body: action.visit_at ? "Give the vendor your arrival code when they arrive." : "You get a message as soon as a time is set."
      };
    case "buyer_ready":
      return { title: `Visit: ${visitWhen(action.visit_at)}`, body: "Tell the vendor you are there and ready. Give them your arrival code when they arrive.", button: "I am ready" };
    case "vendor_arrive":
      if (plan.arrived_at) {
        return { title: "Add the buyer's code", body: "Ask the buyer for their 4-digit arrival code and enter it in the check-in box below. You can mark the visit done after that." };
      }
      return { title: `Visit: ${visitWhen(action.visit_at)}`, body: "Use the check-in box below when you arrive. Ask the buyer for their 4-digit arrival code and enter it." };
    case "vendor_confirm_visit":
      return { title: "Visit in progress", body: "Mark the visit done when you have finished the inspection." };
    case "respond_visit_change":
      return {
        title: `New visit time asked: ${visitWhen(action.visit_at)}`,
        body: plan.visit_change?.reason ? `Reason: ${plan.visit_change.reason}` : "Accept the new time, or keep the current one."
      };
    case "waiting_for_visit_change":
      return { title: `You asked for ${visitWhen(action.visit_at)}`, body: "The other side answers next. The current time stands until they accept." };
    case "booking_cancelled":
      return { title: "Booking cancelled", body: "Nothing more to do here." };
    case "booking_expired":
      return { title: "Booking expired", body: "Nothing more to do here." };
    case "booking_disputed":
      return { title: "Issue under review", body: "Our team will contact both sides." };
    default:
      return { title: "Next step", body: "" };
  }
}
var ACTION_LABELS = {
  skip_inspection: "Skip inspection",
  no_inspection_needed: "No inspection needed",
  agree_skip_inspection: "Agree and ask for price",
  keep_inspection: "Keep inspection",
  accept_fixed_price: "Accept fixed price",
  send_fixed_price: "Send fixed price",
  reschedule: "Reschedule",
  propose_reschedule: "Ask to reschedule",
  cancel_visit: "Cancel visit",
  accept_visit_change: "Accept new time",
  decline_visit_change: "Keep current time",
  withdraw_visit_change: "Withdraw request",
  negotiate_job_price: "Negotiate",
  decline_job_price: "Decline",
  accept_job_counter: "Accept offer",
  keep_job_price: "Keep my price",
  revise_job_quote: "Edit price",
  request_quote_changes: "Ask for changes",
  remind_vendor_price: "Remind the vendor",
  report_no_price: "Report: no price yet",
  report_inspection_not_done: "Inspection did not happen",
  approve_change: "Approve",
  decline_change: "Decline",
  cancel_change_request: "Cancel request",
  report_issue: "Report issue",
  confirm_job_done: "Confirm job done",
  start_job: "Start job",
  mark_job_done: "Mark done",
  raise_extra_work: "Raise extra work",
  rate_vendor: "Rate",
  mark_visit_done: "Mark visit done",
  mark_viewing_done: "Mark viewing done",
  confirm_viewing: "I viewed the property",
  viewing_not_happened: "The viewing did not happen",
  pay_inspection_fee: "Pay inspection fee"
};
function secondaryLabel(action) {
  if (action.key === "accept_fixed_price")
    return `Accept and pay ${money(action.amount_minor)}`;
  return ACTION_LABELS[action.key] ?? "Continue";
}
var VENDOR_NAME = "The vendor";
var DISPUTE_DECIDED = {
  refund_full: "AskAlert decided: refund to the buyer, and the booking is cancelled",
  refund_partial: "AskAlert decided: part of the money goes back to the buyer",
  split: "AskAlert decided: the money is shared and the job ends",
  release_to_vendor: "AskAlert decided: the vendor is paid",
  redo: "AskAlert decided: the work will be done again",
  close: "AskAlert closed the reported issue. Nothing changed"
};
function eventLine(event, viewer, vendorName) {
  const v = vendorName?.trim() || VENDOR_NAME;
  const amount = event.amount_minor != null && event.amount_minor > 0 ? ` ${money(event.amount_minor)}` : "";
  const byBuyer = viewer === "buyer" ? "You" : "The buyer";
  const meta = event.meta ?? {};
  const paid = viewer === "buyer" && typeof meta.paid_total_minor === "number" ? ` ${money(meta.paid_total_minor)}` : amount;
  const feeNote = viewer === "buyer" && typeof meta.processing_fee_minor === "number" && meta.processing_fee_minor > 0 ? ` (includes a ${money(meta.processing_fee_minor)} payment processing fee)` : "";
  const refunded = viewer === "buyer" && typeof meta.refund_words === "string" ? meta.refund_words : null;
  switch (event.event_key) {
    case "booking_initialized":
      return "Booking created";
    case "vendor_chosen":
      return viewer === "buyer" ? `You chose ${v}` : "The buyer chose you";
    case "inspection_fee_due":
      return `Inspection fee due${amount}`;
    case "inspection_fee_paid":
      return `Inspection fee paid${paid}${feeNote}`;
    case "inspection_fee_expired":
      return "Inspection fee was not paid in time";
    case "inspection_fee_credited":
      return `Inspection fee${amount} credited to the job`;
    case "visit_scheduled":
      return typeof meta.scheduled_at === "string" ? `Inspection scheduled for ${new Date(meta.scheduled_at).toLocaleString("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "Inspection scheduled";
    case "visit_done":
      return `${v} completed the visit`;
    case "viewing_marked":
      return `${v} marked the viewing done`;
    case "viewing_confirmed":
      return `${viewer === "buyer" ? "You" : "The buyer"} confirmed the viewing`;
    case "viewing_auto_confirmed":
      return "Viewing confirmed automatically";
    case "visit_photo_requested":
      return viewer === "vendor" ? "Send your visit photo" : `We asked ${v} for a visit photo`;
    case "visit_photo_sent":
      return viewer === "buyer" ? "Photo received" : "Photo sent";
    case "visit_photo_refused":
      return `${viewer === "buyer" ? "You" : "The buyer"} said this is not the person. AskAlert is checking`;
    case "visit_photo_waived":
      return `${viewer === "buyer" ? "You" : "The buyer"} chose to go ahead without the visit photo`;
    case "visit_time_set":
      return typeof meta.visit_at === "string" ? `${event.actor_role === "vendor" ? v : "The visit"} set the visit for ${visitWhen(meta.visit_at)}` : "Visit time set";
    case "visit_change_requested":
      return `${event.actor_role === "buyer" ? byBuyer : v} asked to move the visit to ${visitWhen(typeof meta.to === "string" ? meta.to : null)}`;
    case "visit_rescheduled":
      return `Visit moved to ${visitWhen(typeof meta.to === "string" ? meta.to : null)}`;
    case "visit_change_declined":
      return "The visit time stays the same";
    case "visit_change_withdrawn":
      return "The request to move the visit was withdrawn";
    case "buyer_ready":
      return viewer === "buyer" ? "You said you are ready" : "The buyer is ready";
    case "vendor_arrived":
      return meta.proof === "code" ? `${v} arrived and the code matched` : `${v} checked in`;
    case "vendor_code_added":
      return `${v} added the buyer's code and it matched`;
    case "visit_case_resolved":
      return meta.outcome === "refund_full" ? `AskAlert reviewed the visit and approved a refund of ${refunded ?? "the inspection fee"}` : meta.outcome === "refund_partial" ? `AskAlert reviewed the visit and approved a refund of ${refunded ?? "part of the inspection fee"}` : meta.outcome === "pay_vendor" ? "AskAlert reviewed the visit and decided it counts as booked" : "AskAlert reviewed the visit and kept it open as booked";
    case "visit_case_opened":
      if (meta.reason === "viewing_disputed")
        return `${viewer === "buyer" ? "You" : "The buyer"} said the viewing did not happen. AskAlert is checking`;
      return "Nobody confirmed the visit in time. AskAlert is reviewing it and will contact you";
    case "visit_vendor_no_show":
      return `${v} did not check in. Our team checks the refund`;
    case "visit_buyer_no_show":
      return "The buyer was not there when the vendor arrived";
    case "visit_no_evidence":
    case "visit_conflict":
      return "We could not confirm the visit. Our team will review it and the refund";
    case "priority_rebook_offered":
      return "You can rebook with priority";
    case "noshow_reviewed":
      return "Our team reviewed the missed visit";
    case "job_price_reminder_sent":
      return `${byBuyer} reminded the vendor about the price`;
    case "job_price_case_opened":
      return "AskAlert is checking this booking";
    case "job_price_case_refunded":
      return `AskAlert approved a refund${refunded ? ` of ${refunded}` : amount}`;
    case "job_quote_changes_requested":
      return `${viewer === "buyer" ? "You" : "The buyer"} asked for price changes`;
    case "job_price_sent":
      return `${v} sent a job price${amount}`;
    case "job_price_accepted":
      return `${viewer === "buyer" ? "You" : "The buyer"} accepted the job price${amount}`;
    case "job_price_declined":
      return `${viewer === "buyer" ? "You" : "The buyer"} declined the job price`;
    case "job_counter_proposed":
      return `${byBuyer} offered${amount}`;
    case "job_counter_accepted":
      return `${v} accepted the offer${amount}`;
    case "job_counter_declined":
      return `${v} kept the original price`;
    case "balance_payment_due":
      return `Job balance due${amount}`;
    case "balance_payment_applied":
      return `Job balance paid${paid}${feeNote}`;
    case "service_payment_due":
      return `Payment due${amount}`;
    case "service_payment_applied":
      return `Payment received${paid}${feeNote}`;
    case "inspection_skipped":
      return "Inspection skipped";
    case "skip_inspection_requested":
      return event.actor_role === "buyer" ? `${byBuyer} asked to skip the inspection` : `${v} offered to skip the inspection`;
    case "skip_inspection_agreed":
      return "Both sides agreed to skip the inspection";
    case "skip_inspection_declined":
      return "The inspection stays";
    case "skip_inspection_override":
      return "Our team allowed skipping the inspection";
    case "skip_fixed_price_sent":
      return `${v} sent a fixed price${amount}`;
    case "job_started":
      return `${v} started the job`;
    case "job_marked_done":
    case "vendor_marked_done":
      return `${v} marked the job done`;
    case "job_confirmed_done":
      return "Job completed";
    case "job_auto_confirm_reminder":
      return "Reminder to confirm the job";
    case "inspection_fee_reminder":
      return "Reminder: the inspection fee is due";
    case "no_job_price_timeout":
      return "No job price was sent in time";
    case "fixed_price_accepted":
      return "Fixed price accepted";
    case "change_review_passed":
      return "Extra work request checked";
    case "dispute_decided":
      return DISPUTE_DECIDED[String(meta.decision)] ?? "AskAlert decided the reported issue";
    case "dispute_reopened":
      return "AskAlert is looking at the issue again";
    case "dispute_request_fixed":
      return "AskAlert updated this request after the decision";
    case "job_confirmed":
    case "buyer_confirmed":
      return `${viewer === "buyer" ? "You" : "The buyer"} confirmed the job`;
    case "job_auto_confirmed":
      return "Job completed (confirmed automatically)";
    case "change_requested":
      return `${v} asked for extra work${amount}`;
    case "change_approved":
      return `${byBuyer} approved the extra work${amount}`;
    case "change_declined":
      return `${byBuyer} declined the extra work`;
    case "change_cancelled":
      return `${v} cancelled the extra work request`;
    case "change_work_started":
      return "Extra work started";
    case "change_paid":
    case "change_order_applied":
      return `Extra work paid${paid}${feeNote}`;
    case "payment_refunded":
      return `Refund${refunded ? ` of ${refunded}` : amount}`;
    case "payout_released":
      return `Payout released${amount}`;
    case "booking_cancelled":
      return "Booking cancelled";
    case "booking_disputed":
      return "An issue was raised";
    case "visit_reminder_24h":
      return "Reminder: the inspection is in 24 hours or less";
    case "visit_reminder_2h":
      return "Reminder: the inspection is in 2 hours";
    case "visit_reminder_1h":
      return "Reminder: the inspection is in 1 hour";
    case "visit_reminder_start":
      return "It is time for the inspection";
    case "visit_reminder_late":
      return viewer === "vendor" ? "You have not checked in for the inspection yet" : `${v} has not checked in yet`;
    default:
      return "Booking updated";
  }
}
function serviceHeadline(services, fallbackTitle) {
  if (!services || services.length === 0)
    return cleanTitle(fallbackTitle);
  const first = services[0];
  const total = services.reduce((n, s) => n + Math.max(1, s.quantity), 0);
  const extra = services.length > 1 ? ` +${services.length - 1} more` : "";
  if (first.phrase)
    return `${first.phrase}${extra}`;
  return total > 1 ? `${first.name}${extra}, ${total} items` : `${first.name}${extra}`;
}
function cleanTitle(title) {
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(title))
    return title;
  const words = title.replace(/[-_]/g, " ");
  return fixAcronyms(words.charAt(0).toUpperCase() + words.slice(1));
}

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
var replaceWhatsAppUserIds = (text, mask) => text.replace(USER_ID_IN_TEXT, mask);

// packages/core/dist/money-read.js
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

// packages/channels/src/whatsapp/limits.ts
var WHATSAPP_CLOUD_LIMITS = {
  textBodyMaxChars: 4096,
  interactiveBodyMaxChars: 1024,
  footerMaxChars: 60,
  headerTextMaxChars: 60,
  replyButtonsMax: 3,
  buttonTitleMaxChars: 20,
  ctaDisplayTextMaxChars: 20,
  listSectionsMax: 10,
  listRowsMax: 10,
  listRowTitleMaxChars: 24,
  listRowDescriptionMaxChars: 72,
  listButtonLabelMaxChars: 20,
  templateNameMaxChars: 512
};
function truncateWhatsAppText(text, max) {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(1, max - 1))}\u2026`;
}
function assertWithinLimit(label, value, max) {
  if (value.length > max) {
    return { ok: false, error: `${label}_exceeds_${max}` };
  }
  return { ok: true };
}

// packages/channels/src/whatsapp/builders.ts
function base(to) {
  if (isWhatsAppUserId(to)) return { messaging_product: "whatsapp", recipient_type: "individual", recipient: to };
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: to.replace(/\D/g, "")
  };
}
function buildTextMessage(to, body) {
  const text = truncateWhatsAppText(body, WHATSAPP_CLOUD_LIMITS.textBodyMaxChars);
  const check = assertWithinLimit("text_body", text, WHATSAPP_CLOUD_LIMITS.textBodyMaxChars);
  if (!check.ok) return check;
  return {
    ok: true,
    payload: {
      ...base(to),
      type: "text",
      text: { preview_url: false, body: text }
    }
  };
}
function buildReplyButtonsMessage(to, body, buttons) {
  if (buttons.length === 0 || buttons.length > WHATSAPP_CLOUD_LIMITS.replyButtonsMax) {
    return { ok: false, error: "reply_buttons_count" };
  }
  const bodyText = truncateWhatsAppText(body, WHATSAPP_CLOUD_LIMITS.interactiveBodyMaxChars);
  const check = assertWithinLimit(
    "interactive_body",
    bodyText,
    WHATSAPP_CLOUD_LIMITS.interactiveBodyMaxChars
  );
  if (!check.ok) return check;
  for (const button of buttons) {
    if (!button.id.trim()) return { ok: false, error: "button_id_required" };
    if (button.title.length > WHATSAPP_CLOUD_LIMITS.buttonTitleMaxChars) {
      return { ok: false, error: "button_title_too_long" };
    }
  }
  return {
    ok: true,
    payload: {
      ...base(to),
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: bodyText },
        action: {
          buttons: buttons.map((button) => ({
            type: "reply",
            reply: {
              id: button.id,
              title: truncateWhatsAppText(button.title, WHATSAPP_CLOUD_LIMITS.buttonTitleMaxChars)
            }
          }))
        }
      }
    }
  };
}
function buildCtaUrlMessage(to, body, displayText, url) {
  const bodyText = truncateWhatsAppText(body, WHATSAPP_CLOUD_LIMITS.interactiveBodyMaxChars);
  if (!bodyText) return { ok: false, error: "cta_body_required" };
  const label = truncateWhatsAppText(
    displayText,
    WHATSAPP_CLOUD_LIMITS.ctaDisplayTextMaxChars
  );
  if (!label) return { ok: false, error: "cta_display_text_required" };
  if (!/^https:\/\/\S+$/.test(url.trim())) return { ok: false, error: "cta_url_invalid" };
  return {
    ok: true,
    payload: {
      ...base(to),
      type: "interactive",
      interactive: {
        type: "cta_url",
        body: { text: bodyText },
        action: {
          name: "cta_url",
          parameters: { display_text: label, url: url.trim() }
        }
      }
    }
  };
}
function buildListMessage(to, body, buttonLabel, sections) {
  const bodyText = truncateWhatsAppText(body, WHATSAPP_CLOUD_LIMITS.interactiveBodyMaxChars);
  const label = truncateWhatsAppText(buttonLabel, WHATSAPP_CLOUD_LIMITS.listButtonLabelMaxChars);
  if (sections.length === 0 || sections.length > WHATSAPP_CLOUD_LIMITS.listSectionsMax) {
    return { ok: false, error: "list_sections_count" };
  }
  const rowCount = sections.reduce((sum, section) => sum + section.rows.length, 0);
  if (rowCount === 0 || rowCount > WHATSAPP_CLOUD_LIMITS.listRowsMax) {
    return { ok: false, error: "list_rows_count" };
  }
  return {
    ok: true,
    payload: {
      ...base(to),
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: bodyText },
        action: {
          button: label,
          sections: sections.map((section) => ({
            title: section.title ? truncateWhatsAppText(section.title, WHATSAPP_CLOUD_LIMITS.listRowTitleMaxChars) : void 0,
            rows: section.rows.map((row) => ({
              id: row.id,
              title: truncateWhatsAppText(row.title, WHATSAPP_CLOUD_LIMITS.listRowTitleMaxChars),
              description: row.description ? truncateWhatsAppText(
                row.description,
                WHATSAPP_CLOUD_LIMITS.listRowDescriptionMaxChars
              ) : void 0
            }))
          }))
        }
      }
    }
  };
}
function buildTemplateMessage(to, name, languageCode, components) {
  if (!name.trim() || name.length > WHATSAPP_CLOUD_LIMITS.templateNameMaxChars) {
    return { ok: false, error: "template_name_invalid" };
  }
  return {
    ok: true,
    payload: {
      ...base(to),
      type: "template",
      template: {
        name,
        language: { code: languageCode },
        ...components && components.length > 0 ? { components } : {}
      }
    }
  };
}
function buildImageMessage(to, options) {
  if (!options.id && !options.link) return { ok: false, error: "image_id_or_link_required" };
  const image = options.id ? { id: options.id } : { link: options.link };
  if (options.caption) {
    image.caption = truncateWhatsAppText(options.caption, WHATSAPP_CLOUD_LIMITS.textBodyMaxChars);
  }
  return {
    ok: true,
    payload: {
      ...base(to),
      type: "image",
      image
    }
  };
}
function buildDocumentMessage(to, options) {
  if (!options.id && !options.link) return { ok: false, error: "document_id_or_link_required" };
  const document = options.id ? { id: options.id } : { link: options.link };
  if (options.caption) {
    document.caption = truncateWhatsAppText(
      options.caption,
      WHATSAPP_CLOUD_LIMITS.textBodyMaxChars
    );
  }
  if (options.filename) document.filename = options.filename;
  return {
    ok: true,
    payload: {
      ...base(to),
      type: "document",
      document
    }
  };
}
function buildFromOutboxPayload(to, payload) {
  const kind = String(payload.kind ?? "text");
  if (kind === "text") {
    return buildTextMessage(to, String(payload.body ?? ""));
  }
  if ((kind === "buttons" || kind === "interactive_buttons") && Array.isArray(payload.buttons)) {
    return buildReplyButtonsMessage(
      to,
      String(payload.body ?? ""),
      payload.buttons.map((b) => ({
        id: String(b.id),
        title: String(b.title)
      }))
    );
  }
  if (kind === "cta_url") {
    return buildCtaUrlMessage(
      to,
      String(payload.body ?? ""),
      String(payload.displayText ?? ""),
      String(payload.url ?? "")
    );
  }
  if (kind === "list" && Array.isArray(payload.rows)) {
    return buildListMessage(to, String(payload.body ?? ""), String(payload.buttonLabel ?? "Options"), [
      {
        rows: payload.rows.map((row) => ({
          id: String(row.id),
          title: String(row.title),
          description: row.description ? String(row.description) : void 0
        }))
      }
    ]);
  }
  if (kind === "template") {
    return buildTemplateMessage(
      to,
      String(payload.name ?? ""),
      String(payload.languageCode ?? "en"),
      Array.isArray(payload.components) ? payload.components : void 0
    );
  }
  if (kind === "image") {
    return buildImageMessage(to, {
      id: payload.mediaId ? String(payload.mediaId) : void 0,
      link: payload.link ? String(payload.link) : void 0,
      caption: payload.caption ? String(payload.caption) : void 0
    });
  }
  if (kind === "document") {
    return buildDocumentMessage(to, {
      id: payload.mediaId ? String(payload.mediaId) : void 0,
      link: payload.link ? String(payload.link) : void 0,
      caption: payload.caption ? String(payload.caption) : void 0,
      filename: payload.filename ? String(payload.filename) : void 0
    });
  }
  if (typeof payload.body === "string" && payload.body.trim()) {
    return buildTextMessage(to, payload.body);
  }
  return { ok: false, error: "unsupported_outbox_kind" };
}

// packages/channels/src/whatsapp/errors.ts
var WHATSAPP_ERROR_MAP = {
  131047: {
    type: "reengagement_required",
    retry: false,
    markUnreachable: false,
    needsTemplate: true,
    alert: "warn"
  },
  131026: {
    type: "undeliverable",
    retry: false,
    markUnreachable: true,
    needsTemplate: false,
    alert: "info"
  },
  130429: {
    type: "rate_limited",
    retry: true,
    markUnreachable: false,
    needsTemplate: false,
    alert: "warn"
  },
  80007: {
    type: "rate_limited",
    retry: true,
    markUnreachable: false,
    needsTemplate: false,
    alert: "warn"
  },
  131049: {
    type: "marketing_limit",
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: "warn"
  },
  131051: {
    type: "unsupported_message_type",
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: "warn"
  },
  132e3: {
    type: "template_error",
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: "error",
    disableTemplate: true
  },
  132001: {
    type: "template_error",
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: "error",
    disableTemplate: true
  },
  132012: {
    type: "template_error",
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: "error",
    disableTemplate: true
  },
  190: {
    type: "auth_error",
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: "critical"
  },
  10: {
    type: "auth_error",
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: "critical"
  },
  200: {
    type: "permission_error",
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: "critical"
  }
};
function mapWhatsAppError(code, title) {
  const numeric = typeof code === "number" ? code : typeof code === "string" && code.trim() !== "" ? Number(code) : null;
  const known = numeric != null && Number.isFinite(numeric) ? WHATSAPP_ERROR_MAP[numeric] : void 0;
  if (known) {
    return {
      code: numeric,
      type: known.type,
      retry: known.retry,
      markUnreachable: known.markUnreachable,
      needsTemplate: known.needsTemplate,
      alert: known.alert,
      disableTemplate: "disableTemplate" in known ? Boolean(known.disableTemplate) : false,
      title
    };
  }
  return {
    code: numeric,
    type: "unknown_provider_error",
    retry: false,
    markUnreachable: false,
    needsTemplate: false,
    alert: "error",
    disableTemplate: false,
    title
  };
}

// packages/channels/src/whatsapp/http.ts
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function isRetryableStatus(status) {
  return status === 429 || status >= 500;
}
async function postWhatsAppGraph(options, payload) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15e3;
  const maxRetries = options.maxRetries ?? 3;
  const url = `https://graph.facebook.com/${options.graphVersion}/${options.phoneNumberId}/messages`;
  let attempt = 0;
  while (attempt <= maxRetries) {
    attempt += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timer);
      const body = await response.json().catch(() => null);
      if (response.ok) {
        const messages = body?.messages;
        return {
          ok: true,
          status: response.status,
          wamid: messages?.[0]?.id,
          body
        };
      }
      const errObj = body?.error;
      const mapped = mapWhatsAppError(errObj?.code, errObj?.title ?? errObj?.message);
      if (isRetryableStatus(response.status) && mapped.retry !== false && attempt <= maxRetries) {
        await sleep(250 * 2 ** (attempt - 1));
        continue;
      }
      return {
        ok: false,
        status: response.status,
        error: mapped,
        ambiguousTimeout: false,
        body
      };
    } catch (err) {
      clearTimeout(timer);
      const aborted = err instanceof Error && (err.name === "AbortError" || err.message.includes("abort"));
      if (aborted) {
        return {
          ok: false,
          status: 0,
          error: mapWhatsAppError(null, "timeout"),
          ambiguousTimeout: true,
          body: null
        };
      }
      if (attempt <= maxRetries) {
        await sleep(250 * 2 ** (attempt - 1));
        continue;
      }
      return {
        ok: false,
        status: 0,
        error: mapWhatsAppError(null, "network_error"),
        ambiguousTimeout: false,
        body: null
      };
    }
  }
  return {
    ok: false,
    status: 0,
    error: mapWhatsAppError(null, "exhausted_retries"),
    ambiguousTimeout: false,
    body: null
  };
}
async function getPhoneNumberHealth(options) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = `https://graph.facebook.com/${options.graphVersion}/${options.phoneNumberId}?fields=display_phone_number,quality_rating,messaging_limit_tier`;
  const response = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${options.accessToken}` }
  });
  const raw = await response.json().catch(() => null);
  if (!response.ok) {
    return { ok: false, raw };
  }
  const data = raw;
  return {
    ok: true,
    qualityRating: data.quality_rating,
    messagingLimitTier: data.messaging_limit_tier,
    raw
  };
}

// packages/channels/src/mask-contact.ts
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
  return input.replace(
    /\b(?:zero|oh|o|one|two|three|four|five|six|seven|eight|nine)(?:[\s\-.]*(?:zero|oh|o|one|two|three|four|five|six|seven|eight|nine)){6,}\b/gi,
    (match) => {
      const parts = match.toLowerCase().split(/[\s\-.]+/).filter(Boolean);
      return parts.map((part) => DIGIT_WORDS[part] ?? "").join("");
    }
  );
}
function normalizeForPhoneScan(input) {
  return replaceDigitLookalikes(expandSpelledDigits(input));
}
function collectPhoneMatches(text) {
  const patterns = [
    /\+?\s*234[\s.\-]*\(?(?:0)?[\s.\-]*[789](?:[\s.\-]*\d){9}\b/gi,
    /(?<!\d)0[\s.\-]*[789][\s.\-]*[01](?:[\s.\-]*\d){8}\b/gi,
    /(?<!\d)(?:\+?234|0)[789][01]\d{8}\b/gi
  ];
  const found = /* @__PURE__ */ new Set();
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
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
function restoreKeptPhones(text, kept) {
  return kept.reduce((out, value, index) => out.split(String.fromCharCode(58201 + index)).join(value), text);
}
function maskContactDetails(text) {
  let next = text;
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

// packages/channels/src/whatsapp/send-gate.ts
function digits(value) {
  return value.replace(/\D/g, "");
}
function isAllowlisted(allowlist, phone) {
  const want = digits(phone);
  if (!want) return false;
  for (const entry of allowlist) if (digits(entry) === want) return true;
  return false;
}
function allowlistPhones(allowlist) {
  return [...new Set([...allowlist].map(digits).filter(Boolean).map((d) => `+${d}`))];
}
function isWithinCustomerCareWindow(lastInboundAt, now = /* @__PURE__ */ new Date(), options) {
  if (!lastInboundAt) return false;
  const inbound = Date.parse(lastInboundAt);
  if (!Number.isFinite(inbound)) return false;
  const windowMs = (options?.windowHours ?? 24) * 60 * 60 * 1e3;
  const margin = options?.safetyMarginMs ?? 5 * 60 * 1e3;
  return now.getTime() - inbound < windowMs - margin;
}
function decideSendGate(input) {
  const now = input.now ?? /* @__PURE__ */ new Date();
  const { config, identity } = input;
  if (config.replyMode === "off") {
    return { action: "skip", reason: "reply_mode_off" };
  }
  if (identity.optedOutAt && !input.allowOptedOut) {
    return { action: "skip", reason: "opted_out" };
  }
  if (identity.blocked) {
    return { action: "skip", reason: "blocked" };
  }
  if (identity.unreachable) {
    return { action: "skip", reason: "unreachable" };
  }
  const mask = maskContactDetails(input.body);
  const body = mask.text;
  if (!input.skipEntitlement && input.planState) {
    const entitlement = checkEntitlement(input.planState, "send_whatsapp", { now });
    if (entitlement.outcome === "block") {
      return { action: "skip", reason: "entitlement_blocked", body, masked: mask.masked };
    }
  }
  if (!config.liveEnabled || config.replyMode === "shadow") {
    return { action: "shadow", body, masked: mask.masked };
  }
  if (config.replyMode !== "allowlist" && config.replyMode !== "live") {
    return { action: "skip", reason: "unknown_mode", body, masked: mask.masked };
  }
  if (config.replyMode === "allowlist" && ![identity.phoneE164, identity.userIdKey ?? ""].some((id) => isAllowlisted(config.allowlist, id))) {
    return { action: "skip", reason: "not_allowlisted", body, masked: mask.masked };
  }
  const inWindow = isWithinCustomerCareWindow(identity.lastInboundAt, now, {
    windowHours: config.customerCareWindowHours,
    safetyMarginMs: config.windowSafetyMarginMs
  });
  if (!inWindow) {
    return {
      action: "require_template",
      reason: "outside_customer_care_window",
      body,
      masked: mask.masked
    };
  }
  return { action: "send", mode: config.replyMode, body, masked: mask.masked };
}
function parseReplyMode(raw) {
  if (raw === "off" || raw === "shadow" || raw === "allowlist" || raw === "live") return raw;
  return "shadow";
}
function parseAllowlist(raw) {
  if (!raw?.trim()) return [];
  return raw.split(/[,\s]+/).map((part) => part.trim()).filter(Boolean);
}

// packages/channels/src/whatsapp/outbox-worker.ts
function bodyFromPayload(payload) {
  if (typeof payload.caption === "string" && (payload.kind === "image" || payload.kind === "document")) {
    return payload.caption;
  }
  if (typeof payload.body === "string") return payload.body;
  return "";
}
async function processWhatsAppOutboxBatch(store, config) {
  const workerId = config.workerId ?? `wa-outbox-${crypto.randomUUID().slice(0, 8)}`;
  const batchSize = config.batchSize ?? 10;
  const leaseSeconds = config.leaseSeconds ?? 60;
  const rows = await store.claimBatch(batchSize, leaseSeconds, workerId);
  const result = {
    claimed: rows.length,
    sent: 0,
    shadow: 0,
    skipped: 0,
    failed: 0
  };
  for (const row of rows) {
    const identity = {
      phoneE164: row.phoneE164,
      userIdKey: row.userIdKey,
      optedOutAt: row.optedOutAt,
      blocked: row.blocked,
      unreachable: row.unreachable,
      lastInboundAt: row.lastInboundAt
    };
    const tellSender = async (reason) => {
      if (!row.idempotencyKey.startsWith("relay:") || !store.onRelayNotDelivered) return;
      try {
        await store.onRelayNotDelivered({ idempotencyKey: row.idempotencyKey, reason });
      } catch {
        store.log({ event: "relay_not_delivered_notice_failed", id: row.id });
      }
    };
    const planState = store.loadPlanState ? await store.loadPlanState(row.identityId) : null;
    const rawBody = bodyFromPayload(row.payload);
    let phones = { body: rawBody, kept: [] };
    const conversationId = row.payload.conversationId;
    if (row.idempotencyKey.startsWith("relay:") && typeof conversationId === "string" && store.relayPhonePass) {
      try {
        phones = await store.relayPhonePass({ body: rawBody, conversationId });
      } catch {
        store.log({ event: "relay_phone_pass_failed", id: row.id });
      }
    }
    let gate = decideSendGate({
      config,
      identity,
      body: phones.body,
      planState,
      skipEntitlement: true,
      // STOP is saved before its answer is sent. That answer, and nothing else, may still go.
      allowOptedOut: row.payload.optOutConfirmation === true && row.idempotencyKey.startsWith("optout:")
    });
    if (gate.action === "skip") {
      await store.markStatus(row.id, "skipped", {
        errorCode: gate.reason,
        releaseLease: true
      });
      result.skipped += 1;
      store.log({ event: "outbox_skipped", reason: gate.reason, id: row.id });
      await tellSender(gate.reason);
      continue;
    }
    const serviceWindowOnly = row.payload.serviceWindowOnly === true;
    if (serviceWindowOnly && gate.action === "require_template") {
      await store.markStatus(row.id, "skipped", {
        errorCode: "window_closed_service_only",
        releaseLease: true
      });
      result.skipped += 1;
      store.log({ event: "outbox_skipped", reason: "window_closed_service_only", id: row.id });
      await tellSender("window_closed");
      continue;
    }
    const payloadKind = String(row.payload.kind ?? "text");
    if (gate.action === "require_template" && (payloadKind === "image" || payloadKind === "document")) {
      await store.markStatus(row.id, "failed", {
        errorCode: "131047",
        releaseLease: true
      });
      result.failed += 1;
      store.log({ event: "outbox_media_window_closed", id: row.id });
      continue;
    }
    if (gate.action === "require_template") {
      const template = store.lookupTemplate ? await store.lookupTemplate({ reason: gate.reason, payload: row.payload }) : null;
      if (!template) {
        await store.markStatus(row.id, "failed", {
          errorCode: "no_template",
          releaseLease: true
        });
        result.failed += 1;
        store.log({ event: "outbox_no_template", id: row.id });
        await tellSender("window_closed");
        continue;
      }
      row.payload = {
        kind: "template",
        name: template.name,
        languageCode: template.languageCode,
        ...template.components ? { components: template.components } : {}
      };
    }
    if (gate.action === "send" && row.payload.kind === "template" && typeof row.payload.name !== "string") {
      const text = await store.templateText?.({ payload: row.payload }) ?? null;
      if (!text) {
        await store.markStatus(row.id, "skipped", { errorCode: "template_text_unavailable", releaseLease: true });
        result.skipped += 1;
        store.log({ event: "outbox_skipped", reason: "template_text_unavailable", id: row.id });
        await tellSender("template_text_unavailable");
        continue;
      }
      gate = { ...gate, body: maskContactDetails(text).text };
      row.payload = { ...row.payload, kind: "text" };
    }
    if (gate.action === "shadow") {
      await store.markStatus(row.id, "shadow", { releaseLease: true });
      result.shadow += 1;
      continue;
    }
    const recipient = isUsernameAccountKey(row.phoneE164) ? row.userId : row.phoneE164;
    if (!recipient) {
      await store.markStatus(row.id, "skipped", { errorCode: "username_send_off", releaseLease: true });
      result.skipped += 1;
      store.log({ event: "outbox_skipped", reason: "username_send_off", id: row.id });
      await tellSender("username_send_off");
      continue;
    }
    const sendBody = gate.action === "send" || gate.action === "require_template" ? gate.action === "send" ? restoreKeptPhones(gate.body, phones.kept) : bodyFromPayload(row.payload) : rawBody;
    if (gate.action === "send" && (row.payload.kind === "text" || row.payload.kind === "cta_url")) {
      row.payload = { ...row.payload, body: sendBody };
    }
    if (gate.action === "send" && (row.payload.kind === "image" || row.payload.kind === "document")) {
      row.payload = { ...row.payload, caption: sendBody };
    }
    if (store.preparePayload && (row.payload.kind === "image" || row.payload.kind === "document")) {
      const prepared = await store.preparePayload(row);
      if (!prepared.ok) {
        await store.markStatus(row.id, "failed", {
          errorCode: prepared.errorCode,
          releaseLease: true
        });
        result.failed += 1;
        store.log({ event: "outbox_media_prepare_failed", id: row.id, code: prepared.errorCode });
        continue;
      }
      row.payload = prepared.payload;
    }
    let toSend = row.payload;
    if (typeof row.payload.clubGroupLink === "string") {
      const link = gate.action === "send" ? await store.clubGroupLink?.({ identityId: row.identityId, side: row.payload.clubGroupLink }) ?? null : null;
      if (!link) {
        await store.markStatus(row.id, "skipped", { errorCode: "club_link_unavailable", releaseLease: true });
        result.skipped += 1;
        store.log({ event: "outbox_skipped", reason: "club_link_unavailable", id: row.id });
        continue;
      }
      toSend = { ...row.payload, body: String(row.payload.body ?? "").replace("[group link]", () => link) };
    }
    const built = buildFromOutboxPayload(recipient, toSend);
    if (!built.ok) {
      await store.markStatus(row.id, "failed", {
        errorCode: built.error,
        releaseLease: true
      });
      result.failed += 1;
      continue;
    }
    if (store.consumeEntitlement && !serviceWindowOnly && row.payload.replyToInbound !== true) {
      const isTemplate = String(row.payload.kind ?? "") === "template";
      const metered = await store.consumeEntitlement({
        identityId: row.identityId,
        action: isTemplate ? "send_whatsapp_template" : "send_whatsapp_service",
        idempotencyKey: `outbox:${row.idempotencyKey}`,
        context: { kind: isTemplate ? "template" : "service", outbox_id: row.id }
      });
      if (metered.blocked) {
        await store.markStatus(row.id, "skipped", {
          errorCode: metered.reason ?? "entitlement_blocked",
          releaseLease: true
        });
        result.skipped += 1;
        store.log({
          event: "outbox_entitlement_blocked",
          id: row.id,
          reason: metered.reason
        });
        await tellSender(metered.reason ?? "entitlement_blocked");
        continue;
      }
    }
    const graphResult = await postWhatsAppGraph(config.graph, built.payload);
    if (!graphResult.ok) {
      if (graphResult.ambiguousTimeout) {
        await store.markStatus(row.id, "failed", {
          errorCode: "ambiguous_timeout",
          releaseLease: true
        });
        result.failed += 1;
        continue;
      }
      const mapped = graphResult.error;
      if (mapped.markUnreachable) {
        await store.markIdentityUnreachable(row.identityId);
      }
      if (store.recordTemplateResult && row.payload.kind === "template" && typeof row.payload.name === "string") {
        await store.recordTemplateResult({
          templateName: row.payload.name,
          ok: false,
          errorCode: mapped.type
        });
      }
      await store.markStatus(row.id, mapped.retry ? "queued" : "failed", {
        // Meta's own number is kept when we do not know it, so staff can look it up.
        errorCode: mapped.type === "unknown_provider_error" && mapped.code !== null ? `${mapped.type}_${mapped.code}` : mapped.type,
        releaseLease: true
      });
      if (mapped.retry) {
      } else {
        result.failed += 1;
      }
      store.log({ event: "outbox_send_failed", code: mapped.type, id: row.id });
      continue;
    }
    if (store.recordTemplateResult && row.payload.kind === "template" && typeof row.payload.name === "string") {
      await store.recordTemplateResult({
        templateName: row.payload.name,
        ok: true
      });
    }
    await store.markStatus(row.id, "sent", {
      providerWamid: graphResult.wamid,
      releaseLease: true
    });
    if (graphResult.wamid && row.threadId && store.insertOutboundMessage) {
      await store.insertOutboundMessage({
        threadId: row.threadId,
        wamid: graphResult.wamid,
        // The delivery log never keeps a phone number.
        body: phones.kept.length ? maskContactDetails(sendBody).text : sendBody,
        messageId: row.messageId
      });
    }
    if (store.recordUsage) {
      const isTemplate = row.payload.kind === "template";
      const costMinor = estimateCost({
        type: isTemplate ? "wa_template" : "wa_service",
        units: 1
      });
      await store.recordUsage({
        identityId: row.identityId,
        kind: "wa_service",
        costMinor,
        isTemplate
      });
    }
    result.sent += 1;
  }
  return result;
}
function reactToStatusEvent(input) {
  if (input.status !== "failed") {
    return { markUnreachable: false, mappedType: input.status, retry: false };
  }
  const mapped = mapWhatsAppError(input.errorCode);
  return {
    markUnreachable: mapped.markUnreachable,
    mappedType: mapped.type,
    retry: mapped.retry
  };
}

// packages/channels/src/whatsapp/templates/types.ts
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
var EVENT_TO_TEMPLATE = {
  // Pack 1
  request_received: "askalert_request_received",
  quotes_ready: "askalert_quotes_ready",
  lead_alert: "askalert_vendor_lead",
  booking_confirmed: "askalert_booking_confirmed",
  payment_issue: "askalert_payment_update",
  reminder: "askalert_job_reminder",
  claim_update: "askalert_claim_update",
  signin_link: "askalert_signin_link",
  // Pack 2
  inspection_scheduled: "askalert_inspection_scheduled",
  inspection_quote_ready: "askalert_inspection_quote_ready",
  request_expired: "askalert_request_expired",
  balance_due: "askalert_balance_due",
  review_request: "askalert_review_request",
  payment_received_vendor: "askalert_payment_received_vendor",
  // Pack 3 (Prompt 134)
  inspection_choice: "askalert_inspection_choice",
  payment_due: "askalert_payment_due",
  job_price_ready: "askalert_job_price_ready",
  inspection_reminder: "askalert_inspection_reminder",
  inspection_booked: "askalert_inspection_fee_receipt",
  visit_photo_ready: "askalert_visit_photo_ready",
  bank_changed: "askalert_bank_changed",
  visit_late_buyer: "askalert_visit_late_buyer",
  visit_late_vendor: "askalert_visit_late_vendor",
  change_request: "askalert_change_request",
  job_done_confirm: "askalert_job_done_confirm",
  inspection_reminder_vendor: "askalert_inspection_reminder_vendor",
  inspection_choice_vendor: "askalert_inspection_choice_vendor",
  job_price_ready_vendor: "askalert_job_price_ready_vendor",
  vendor_offer: "askalert_vendor_offer"
};

// packages/channels/src/whatsapp/templates/lint.ts
var PROMO_PATTERNS = [
  /\boffer\b/i,
  /\bdiscount\b/i,
  /\bsale\b/i,
  /\blimited time\b/i,
  /\bfree gift\b/i,
  /\bpromo(tion)?\b/i,
  /\bdeal\b/i,
  /\bcoupon\b/i
];
function lintTemplateContent(input) {
  const errors = [];
  const warnings = [];
  if (input.category !== "UTILITY" && input.category !== "MARKETING") {
    errors.push("category_must_be_utility_or_marketing");
  }
  if (input.category === "UTILITY") {
    for (const pattern of PROMO_PATTERNS) {
      if (pattern.test(input.body)) {
        errors.push(`promotional_wording:${pattern.source}`);
      }
    }
  }
  if (input.category === "MARKETING") {
    if (!/\breply\s+stop\b/i.test(input.body)) {
      errors.push("marketing_requires_reply_stop");
    }
  }
  if (/\b(escrow|held funds|protected funds|hold payment)\b/i.test(input.body)) {
    errors.push("banned_payment_wording");
  }
  return { ok: errors.length === 0, errors, warnings };
}

// packages/channels/src/whatsapp/templates/sanitize.ts
var MAX_VAR_LENGTH = 60;
var MAX_OWN_LINK_LENGTH = 200;
var OWN_LINK = /^https:\/\/www\.askalert\.com\/\S*$/;
function sanitizeTemplateVariable(raw, options) {
  if (raw == null) {
    return options?.allowEmpty ? { ok: true, value: "" } : { ok: false, error: "missing_variable" };
  }
  if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") {
    return { ok: false, error: "invalid_variable_type" };
  }
  let value = String(raw);
  if (/[\r\n\t]/.test(value)) {
    value = value.replace(/[\r\n\t]+/g, " ");
  }
  value = value.replace(/ {2,}/g, " ").trim();
  const max = options?.maxLength ?? (OWN_LINK.test(value) ? MAX_OWN_LINK_LENGTH : MAX_VAR_LENGTH);
  if (value.length > max) {
    return { ok: false, error: "variable_too_long" };
  }
  if (!value && !options?.allowEmpty) {
    return { ok: false, error: "empty_variable" };
  }
  return { ok: true, value };
}
function sanitizeVariableMap(names, values) {
  const positional = [];
  for (const name of names) {
    const result = sanitizeTemplateVariable(values[name]);
    if (!result.ok) {
      return { ok: false, error: `${name}:${result.error}` };
    }
    positional.push(result.value);
  }
  if (Object.keys(values).length < names.length) {
    return { ok: false, error: "parameter_count_mismatch" };
  }
  return { ok: true, positional };
}

// packages/channels/src/whatsapp/templates/quiet-hours.ts
function lagosHour(now) {
  return (now.getUTCHours() + 1) % 24;
}
function isInQuietHours(now, quiet = DEFAULT_QUIET_HOURS, _timeZone = "Africa/Lagos") {
  void _timeZone;
  const hour = lagosHour(now);
  const { startHour, endHour } = quiet;
  if (startHour === endHour) return false;
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  return hour >= startHour || hour < endHour;
}
function nextQuietHoursEnd(now, quiet = DEFAULT_QUIET_HOURS, _timeZone = "Africa/Lagos") {
  void _timeZone;
  const hoursUntilEnd = (quiet.endHour - lagosHour(now) + 24) % 24 || 24;
  return new Date(Math.floor(now.getTime() / 36e5) * 36e5 + hoursUntilEnd * 36e5);
}

// packages/channels/src/whatsapp/templates/build-components.ts
var DYNAMIC_BUTTON_MARK = "{{1}}";
function dynamicButtonIndex(template) {
  return template.buttons.findIndex((b) => b.type === "url" && b.url.includes(DYNAMIC_BUTTON_MARK));
}
function buildTemplateComponents(template, values, buttonValue) {
  if (template.status !== "approved") {
    return { ok: false, error: `template_not_approved:${template.status}` };
  }
  const sanitized = sanitizeVariableMap(template.variableNames, values);
  if (!sanitized.ok) {
    return { ok: false, error: sanitized.error };
  }
  if (sanitized.positional.length !== template.variableNames.length) {
    return { ok: false, error: "parameter_count_mismatch" };
  }
  const components = [
    {
      type: "body",
      parameters: sanitized.positional.map((text) => ({
        type: "text",
        text
      }))
    }
  ];
  const at = dynamicButtonIndex(template);
  if (at >= 0) {
    if (typeof buttonValue !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(buttonValue)) {
      return { ok: false, error: "button_value_invalid" };
    }
    components.push({ type: "button", sub_type: "url", index: String(at), parameters: [{ type: "text", text: buttonValue }] });
  }
  return {
    ok: true,
    name: template.name,
    languageCode: template.languageCode,
    components
  };
}

// packages/channels/src/whatsapp/templates/route.ts
function routeWhatsAppNotification(input) {
  const now = input.now ?? /* @__PURE__ */ new Date();
  const templateName = EVENT_TO_TEMPLATE[input.event];
  if (!templateName) {
    return { action: "skip", reason: "unknown_event" };
  }
  if (input.category === "MARKETING") {
    if (!input.marketingOptIn) {
      return { action: "skip", reason: "marketing_opt_in_required" };
    }
    const cap = input.marketingWeeklyCap ?? 2;
    if ((input.marketingSendsLast7d ?? 0) >= cap) {
      return { action: "skip", reason: "marketing_cap_reached" };
    }
  }
  const inWindow = isWithinCustomerCareWindow(input.lastInboundAt, now);
  const needsTemplate = Boolean(input.businessInitiated) || input.category === "MARKETING" || !inWindow;
  if (!needsTemplate) {
    return { action: "free_form", reason: "inside_customer_care_window" };
  }
  const quiet = !input.critical && isInQuietHours(now);
  if (quiet) {
    const notBefore = nextQuietHoursEnd(now).toISOString();
    return {
      action: "queue_until_morning",
      templateName,
      notBefore,
      reason: "quiet_hours"
    };
  }
  return {
    action: "template",
    templateName,
    reason: input.businessInitiated ? "business_initiated" : "outside_customer_care_window"
  };
}
function resolveTemplateWithFallback(input) {
  const found = input.registry.find((t) => t.name === input.templateName);
  const fallbackChannel = input.hasPushSubscription ? "push" : "email";
  if (!found) {
    return {
      action: "fallback",
      templateName: input.templateName,
      reason: "template_missing",
      fallbackChannel,
      alertAdmin: true
    };
  }
  if (found.status === "disabled" || found.status === "paused") {
    return {
      action: "fallback",
      templateName: input.templateName,
      reason: "template_disabled",
      fallbackChannel,
      alertAdmin: true
    };
  }
  if (found.status !== "approved") {
    return {
      action: "fallback",
      templateName: input.templateName,
      reason: "template_not_approved",
      fallbackChannel,
      alertAdmin: true
    };
  }
  return { action: "send_template", template: found };
}

// packages/channels/src/whatsapp/templates/health.ts
function parseGraphPhoneHealth(payload) {
  const obj = payload && typeof payload === "object" ? payload : {};
  const rawQuality = String(obj.quality_rating ?? "").toUpperCase();
  const qualityRating = rawQuality === "GREEN" || rawQuality === "YELLOW" || rawQuality === "RED" ? rawQuality : "UNKNOWN";
  const rawTier = String(obj.messaging_limit_tier ?? "").toUpperCase();
  const messagingLimitTier = rawTier === "TIER_250" || rawTier === "TIER_1K" || rawTier === "TIER_10K" || rawTier === "TIER_100K" || rawTier === "TIER_UNLIMITED" ? rawTier : "UNKNOWN";
  return {
    qualityRating,
    messagingLimitTier,
    verifiedName: typeof obj.verified_name === "string" ? obj.verified_name : null,
    displayPhoneNumber: typeof obj.display_phone_number === "string" ? obj.display_phone_number : null
  };
}

// packages/channels/src/whatsapp/templates/sync.ts
var META_TEMPLATE_FIELDS = "id,name,language,status,category,rejected_reason,parameter_format,components";
function mapMetaStatus(raw) {
  const value = (raw ?? "").toUpperCase();
  if (value === "APPROVED" || value === "ACTIVE") return "approved";
  if (value === "PENDING" || value === "IN_REVIEW" || value === "IN_APPEAL") return "submitted";
  if (value === "REJECTED") return "rejected";
  if (value === "PAUSED") return "paused";
  if (value === "DISABLED" || value === "DELETED") return "disabled";
  return null;
}
function normalizeLang(code) {
  const lower = code.toLowerCase().replace("_", "-");
  if (lower.startsWith("en")) return "en";
  return lower;
}
function parseLiveTemplates(nodes) {
  return nodes.flatMap((node) => {
    if (!node.name) return [];
    const parts = node.components ?? [];
    const body = parts.find((c) => c.type?.toUpperCase() === "BODY")?.text ?? null;
    const buttons = (parts.find((c) => c.type?.toUpperCase() === "BUTTONS")?.buttons ?? []).map((b) => ({
      type: (b.type ?? "unknown").toLowerCase(),
      text: b.text ?? "",
      ...b.url ? { url: b.url } : {}
    }));
    const names = [...(body ?? "").matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1] ?? "");
    return [{
      name: node.name,
      language: node.language ?? "en",
      category: node.category?.toUpperCase() ?? null,
      status: mapMetaStatus(node.status) ?? "paused",
      body,
      buttons,
      variable_style: names.length === 0 ? "none" : node.parameter_format?.toUpperCase() === "NAMED" || names.some((n) => !/^\d+$/.test(n)) ? "named" : "numbered",
      meta_template_id: node.id ?? null,
      rejection_reason: node.rejected_reason && node.rejected_reason !== "NONE" ? node.rejected_reason : null
    }];
  });
}
function parseMetaTemplateSync(nodes, now = /* @__PURE__ */ new Date()) {
  const syncedAt = now.toISOString();
  const patches = [];
  for (const node of nodes) {
    if (!node.name) continue;
    const status = mapMetaStatus(node.status);
    if (!status) continue;
    patches.push({
      name: node.name,
      languageCode: normalizeLang(node.language ?? "en"),
      status,
      metaTemplateId: node.id ?? null,
      rejectionReason: node.rejected_reason ?? null,
      lastSyncedAt: syncedAt
    });
  }
  return patches;
}
var MAX_META_TEMPLATE_PAGES = 20;
async function collectMetaTemplates(fetchPage, firstUrl) {
  const nodes = [];
  let url = firstUrl;
  let pages = 0;
  while (url && pages < MAX_META_TEMPLATE_PAGES) {
    const page = await fetchPage(url);
    pages += 1;
    nodes.push(...page.data ?? []);
    const next = page.paging?.next;
    url = next && /^https:\/\/graph\.facebook\.com\//.test(next) ? next : void 0;
  }
  return { nodes, pages, complete: !url };
}
function unregisteredTemplateNames(patches, registry) {
  const known = new Set(registry.map((r) => `${r.name}|${normalizeLang(r.languageCode)}`));
  const out = /* @__PURE__ */ new Set();
  for (const p of patches) {
    if (!known.has(`${p.name}|${normalizeLang(p.languageCode)}`)) out.add(p.name);
  }
  return [...out].sort();
}

// packages/channels/src/whatsapp/templates/test-send.ts
function renderTemplateText(body, variables) {
  return body.replace(/\{\{(\w+)\}\}/g, (_m, key) => {
    const value = variables[key];
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : `{{${key}}}`;
  });
}
function planTemplateTestSend(input) {
  const now = input.now ?? /* @__PURE__ */ new Date();
  const simulatedLastInboundAt = input.windowOverride === "inside_24h" ? new Date(now.getTime() - 6e4).toISOString() : new Date(now.getTime() - 26 * 60 * 60 * 1e3).toISOString();
  const sanitized = sanitizeVariableMap(input.template.variableNames, input.variables);
  const needsButtonValue = dynamicButtonIndex(input.template) >= 0;
  const buttonValueOk = typeof input.buttonValue === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.buttonValue);
  const renderedText = renderTemplateText(input.template.body, input.variables);
  if (!sanitized.ok) {
    return {
      ok: false,
      error: sanitized.error,
      renderedText,
      simulatedLastInboundAt,
      estimatedCostMinor: 0,
      currency: "NGN"
    };
  }
  if (needsButtonValue && !buttonValueOk) {
    return { ok: false, error: "button_value_not_booking_id", renderedText, simulatedLastInboundAt, estimatedCostMinor: 0, currency: "NGN" };
  }
  const eventKey = input.template.notificationEvent ?? "request_received";
  const route = routeWhatsAppNotification({
    event: eventKey,
    lastInboundAt: simulatedLastInboundAt,
    critical: true,
    category: input.template.category,
    marketingOptIn: input.marketingOptIn ?? false,
    now
  });
  if (route.action === "skip") {
    return {
      ok: false,
      error: route.reason,
      renderedText,
      simulatedLastInboundAt,
      estimatedCostMinor: 0,
      currency: "NGN"
    };
  }
  const mode = route.action === "free_form" ? "free_form" : "template";
  const estimatedCostMinor = estimateCost({
    type: mode === "template" ? "wa_template" : "wa_service",
    units: 1
  });
  if (mode === "template") {
    const built = buildTemplateComponents(input.template, input.variables, input.buttonValue);
    if (!built.ok) {
      return {
        ok: false,
        error: built.error,
        renderedText,
        simulatedLastInboundAt,
        estimatedCostMinor,
        currency: "NGN"
      };
    }
    return {
      ok: true,
      mode: "template",
      renderedText,
      simulatedLastInboundAt,
      estimatedCostMinor,
      currency: "NGN",
      components: built.components,
      reason: route.reason
    };
  }
  const urlButton = input.template.buttons.find((button) => button.type === "url");
  return {
    ok: true,
    mode: "free_form",
    renderedText,
    simulatedLastInboundAt,
    estimatedCostMinor,
    currency: "NGN",
    ...urlButton && urlButton.type === "url" ? { cta: { displayText: urlButton.text, url: urlButton.url.replace(DYNAMIC_BUTTON_MARK, input.buttonValue ?? "") } } : {},
    reason: route.reason
  };
}

// packages/channels/src/whatsapp/buyer-quote-delivery.ts
function decideBuyerQuoteDelivery(input) {
  if (!input.phoneE164.trim()) {
    return { action: "skip", reason: "no_phone" };
  }
  if (!input.liveEnabled) {
    return { action: "skip", reason: "live_disabled" };
  }
  if (input.replyMode === "off") {
    return { action: "skip", reason: "reply_mode_off" };
  }
  if (input.replyMode === "allowlist" && !isAllowlisted(input.allowlist, input.phoneE164)) {
    return { action: "skip", reason: "not_allowlisted" };
  }
  if (input.quietHours) {
    return { action: "skip", reason: "quiet_hours" };
  }
  if (!input.whatsappEnabled) {
    if (input.freeNudgeAvailable) {
      return { action: "template", templateEvent: "quotes_ready", reason: "free_nudge" };
    }
    return { action: "skip", reason: "entitlement_blocked" };
  }
  const now = new Date(input.nowMs ?? Date.now());
  if (isWithinCustomerCareWindow(input.lastInboundAt, now)) {
    return { action: "interactive", reason: "window_open" };
  }
  return { action: "template", templateEvent: "quotes_ready", reason: "window_closed" };
}
function buyerQuoteOutboxPayload(input) {
  if (input.mode === "template") {
    return {
      channel: "whatsapp",
      kind: "template",
      notificationEvent: "quotes_ready",
      templateName: "askalert_quotes_ready",
      templateValues: input.templateValues ?? {},
      templateButtonValue: input.requestId,
      requestId: input.requestId,
      deliveryId: input.deliveryId,
      freeNudge: Boolean(input.freeNudge),
      compareUrl: input.compareUrl
    };
  }
  return {
    channel: "whatsapp",
    kind: "buttons",
    body: input.body,
    buttons: input.buttons ?? [],
    requestId: input.requestId,
    deliveryId: input.deliveryId,
    compareUrl: input.compareUrl
  };
}
function buildBuyerQuoteCardPayload(input) {
  const card = buildWhatsAppQuoteCard({
    sentAtMs: input.sentAtMs,
    requestId: input.requestId,
    options: input.options,
    compareUrl: input.compareUrl,
    formatMoney: input.formatMoney
  });
  return {
    card,
    quoteIds: card.quoteIds,
    outbox: buyerQuoteOutboxPayload({
      requestId: input.requestId,
      deliveryId: input.deliveryId,
      mode: "interactive",
      body: card.body,
      buttons: card.buttons,
      compareUrl: input.compareUrl
    })
  };
}

// packages/channels/src/whatsapp/media/policy.ts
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
  if (bytes.length >= 2 && bytes[0] === 77 && bytes[1] === 90) return true;
  if (bytes.length >= 4 && bytes[0] === 127 && bytes[1] === 69 && bytes[2] === 76 && bytes[3] === 70) {
    return true;
  }
  if (bytes.length >= 2 && bytes[0] === 35 && bytes[1] === 33) return true;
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

// packages/channels/src/whatsapp/media/checksum.ts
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
  if (!raw) return true;
  if (raw.toLowerCase() === actualHex) return true;
  try {
    const decoded = Uint8Array.from(atob(raw), (char) => char.charCodeAt(0));
    return bytesToHex(decoded) === actualHex;
  } catch {
    return false;
  }
}

// packages/channels/src/whatsapp/media/exif.ts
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
  if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216) return bytes;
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
    if (!drop) parts.push(bytes.subarray(i, i + 2 + length));
    i += 2 + length;
  }
  if (i < bytes.length) parts.push(bytes.subarray(i));
  return concat(parts);
}
function readUint32(bytes, offset) {
  return (bytes[offset] ?? 0) << 24 | (bytes[offset + 1] ?? 0) << 16 | (bytes[offset + 2] ?? 0) << 8 | (bytes[offset + 3] ?? 0);
}
function chunkType(bytes, offset) {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0
  );
}
var PNG_DROP = /* @__PURE__ */ new Set(["eXIf", "tEXt", "iTXt", "zTXt"]);
function stripPngMetadata(bytes) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8 || signature.some((value, index) => bytes[index] !== value)) return bytes;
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
    if (!PNG_DROP.has(type)) parts.push(bytes.subarray(i, chunkEnd));
    i = chunkEnd;
    if (type === "IEND") break;
  }
  return concat(parts);
}
function stripWebpMetadata(bytes) {
  if (bytes.length < 12 || chunkType(bytes, 0) !== "RIFF" || chunkType(bytes, 8) !== "WEBP") return bytes;
  const parts = [bytes.slice(0, 12)];
  let i = 12;
  while (i + 8 <= bytes.length) {
    const type = chunkType(bytes, i);
    const size = ((bytes[i + 4] ?? 0) | (bytes[i + 5] ?? 0) << 8 | (bytes[i + 6] ?? 0) << 16) + (bytes[i + 7] ?? 0) * 16777216;
    const end = Math.min(i + 8 + size + size % 2, bytes.length);
    if (type !== "EXIF" && type !== "XMP ") {
      const chunk = bytes.slice(i, end);
      if (type === "VP8X" && chunk.length > 8) chunk[8] = (chunk[8] ?? 0) & ~12;
      parts.push(chunk);
    }
    i = end;
  }
  const out = concat(parts);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}
function stripImageMetadata(bytes, mimeType) {
  if (mimeType === "image/jpeg") return stripJpegMetadata(bytes);
  if (mimeType === "image/png") return stripPngMetadata(bytes);
  if (mimeType === "image/webp") return stripWebpMetadata(bytes);
  return bytes;
}

// packages/channels/src/whatsapp/media/download.ts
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
    const response = await fetchWithTimeout(
      fetchImpl,
      graphMediaUrl(options, mediaId),
      { headers: { Authorization: `Bearer ${options.accessToken}` } },
      timeoutMs
    );
    if (response.status === 404) return { ok: false, code: "expired", retryable: false };
    if (response.status === 429 || response.status >= 500) {
      return { ok: false, code: "unavailable", retryable: true };
    }
    if (!response.ok) return { ok: false, code: "unavailable", retryable: false };
    const body = await response.json().catch(() => null);
    if (!body?.url) return { ok: false, code: "expired", retryable: false };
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
    const response = await fetchWithTimeout(
      fetchImpl,
      url,
      { headers: { Authorization: `Bearer ${options.accessToken}` } },
      timeoutMs
    );
    if (response.status === 404) return { ok: false, code: "expired", retryable: true };
    if (response.status === 429 || response.status >= 500) {
      return { ok: false, code: "unavailable", retryable: true };
    }
    if (!response.ok) return { ok: false, code: "unavailable", retryable: false };
    const lengthHeader = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(lengthHeader) && lengthHeader > maxBytes) {
      return { ok: false, code: "oversize", retryable: false };
    }
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) return { ok: false, code: "oversize", retryable: false };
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
  if (!meta.ok) return meta;
  if (meta.meta.fileSize != null && meta.meta.fileSize > input.maxBytes) {
    return { ok: false, code: "oversize", retryable: false };
  }
  if (input.allowMime && meta.meta.mimeType && !input.allowMime(meta.meta.mimeType)) {
    return { ok: false, code: "disallowed", retryable: false };
  }
  let bytes = await readBytes(options, meta.meta.url, timeoutMs, input.maxBytes);
  if (!bytes.ok && bytes.code === "expired") {
    meta = await readMeta(options, input.mediaId, timeoutMs);
    if (!meta.ok) return { ok: false, code: "expired", retryable: false };
    bytes = await readBytes(options, meta.meta.url, timeoutMs, input.maxBytes);
  } else if (!bytes.ok && bytes.retryable) {
    bytes = await readBytes(options, meta.meta.url, timeoutMs, input.maxBytes);
  }
  if (!bytes.ok) return bytes;
  return {
    ok: true,
    bytes: bytes.bytes,
    mimeType: meta.meta.mimeType,
    byteSize: bytes.bytes.byteLength,
    sha256: meta.meta.sha256
  };
}

// packages/channels/src/whatsapp/media/upload.ts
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
    if (!response.ok || !body?.id) return { ok: false, error: "media_upload_failed" };
    return { ok: true, mediaId: body.id };
  } catch {
    return { ok: false, error: "media_upload_failed" };
  } finally {
    clearTimeout(timer);
  }
}

// packages/channels/src/whatsapp/media/transcription.ts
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

// packages/channels/src/whatsapp/media/thumbnail.ts
var TINY_JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGf/9k="
  ),
  (char) => char.charCodeAt(0)
);
function buildImagePreview(strippedBytes, maxBytes) {
  if (strippedBytes.length > 0 && strippedBytes.length <= maxBytes) {
    return { bytes: strippedBytes, degraded: false };
  }
  return { bytes: TINY_JPEG, degraded: true };
}

// packages/channels/src/whatsapp/media/pipeline.ts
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
    await runtime.records.linkPhoto(
      id,
      input.threadId,
      input.requestId,
      runtime.config.maxPhotosPerRequest
    );
  }
  return {
    status: "stored",
    transcript: transcript ?? void 0,
    lowConfidence,
    politeBody: lowConfidence ? politeMediaMessage("low_confidence") : void 0,
    mediaId: id
  };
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

// packages/channels/src/whatsapp/booking-wa.ts
var BOOKING_BUTTON_PREFIX = "bk1.";
var BOOKING_BUTTON_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
var MAX_BUTTON_ID = 256;
var encoder = new TextEncoder();
function b64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function hmac(secret, message) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}
async function signBookingButton(secret, userId, claims) {
  if (!secret) throw new Error("booking_button_secret_missing");
  const payload = b64url(
    encoder.encode(
      JSON.stringify({ b: claims.bookingId.replace(/-/g, ""), a: claims.action, v: claims.stateVersion, e: Math.floor(claims.expiresAtMs / 1e3) })
    )
  );
  const sig = b64url((await hmac(secret, `${payload}|${userId}`)).slice(0, 16));
  const token = `${BOOKING_BUTTON_PREFIX}${payload}.${sig}`;
  if (token.length > MAX_BUTTON_ID) throw new Error("booking_button_too_long");
  return token;
}
var BOOKING_WA_RULES = {
  booking_initialized: [{ to: "buyer", kind: "payment_due" }],
  inspection_fee_reminder: [{ to: "buyer", kind: "payment_due" }],
  skip_inspection_requested: [
    { to: "vendor", kind: "inspection_choice" },
    { to: "buyer", kind: "inspection_choice" }
  ],
  skip_inspection_agreed: [{ to: "vendor", kind: "inspection_choice" }],
  skip_inspection_declined: [{ to: "buyer", kind: "payment_due" }, { to: "vendor", kind: "info" }],
  skip_fixed_price_sent: [{ to: "buyer", kind: "job_price_ready" }],
  inspection_fee_paid: [
    { to: "vendor", kind: "booking_paid", urgent: true },
    { to: "buyer", kind: "inspection_paid", urgent: true }
  ],
  visit_done: [{ to: "vendor", kind: "info" }],
  job_price_sent: [{ to: "buyer", kind: "job_price_ready" }],
  job_counter_proposed: [{ to: "vendor", kind: "job_price_ready" }],
  job_counter_accepted: [{ to: "buyer", kind: "payment_due" }],
  job_counter_declined: [{ to: "buyer", kind: "job_price_ready" }],
  job_price_accepted: [{ to: "buyer", kind: "payment_due" }],
  balance_payment_applied: [
    { to: "vendor", kind: "booking_paid", urgent: true },
    { to: "buyer", kind: "payment_received", urgent: true }
  ],
  service_payment_applied: [
    { to: "vendor", kind: "booking_paid", urgent: true },
    { to: "buyer", kind: "payment_received", urgent: true }
  ],
  change_requested: [{ to: "buyer", kind: "change_request" }],
  change_approved: [{ to: "vendor", kind: "info" }],
  change_declined: [{ to: "vendor", kind: "info" }],
  change_paid: [{ to: "vendor", kind: "booking_paid", urgent: true }],
  vendor_marked_done: [{ to: "buyer", kind: "job_done_confirm" }],
  job_marked_done: [{ to: "buyer", kind: "job_done_confirm" }],
  job_auto_confirm_reminder: [{ to: "buyer", kind: "job_done_confirm" }],
  visit_time_set: [{ to: "buyer", kind: "inspection_reminder" }],
  visit_rescheduled: [{ to: "buyer", kind: "inspection_reminder" }, { to: "vendor", kind: "inspection_reminder" }],
  visit_change_requested: [{ to: "buyer", kind: "info" }, { to: "vendor", kind: "info" }],
  visit_change_declined: [{ to: "buyer", kind: "info" }, { to: "vendor", kind: "info" }],
  buyer_ready: [{ to: "vendor", kind: "info" }],
  visit_photo_requested: [{ to: "vendor", kind: "info" }],
  visit_photo_sent: [{ to: "buyer", kind: "visit_photo_ready", urgent: true }],
  visit_photo_refused: [{ to: "vendor", kind: "info", urgent: true }],
  // The vendor hears back too: with the code in, this is where 'Mark visit done' comes from.
  vendor_arrived: [{ to: "buyer", kind: "info" }, { to: "vendor", kind: "info" }],
  vendor_code_added: [{ to: "vendor", kind: "info" }],
  visit_vendor_no_show: [{ to: "buyer", kind: "info", urgent: true }, { to: "vendor", kind: "info" }],
  viewing_marked: [{ to: "buyer", kind: "info" }],
  viewing_confirmed: [{ to: "vendor", kind: "info" }],
  visit_buyer_no_show: [{ to: "buyer", kind: "info" }, { to: "vendor", kind: "info" }],
  visit_no_evidence: [{ to: "buyer", kind: "info", urgent: true }, { to: "vendor", kind: "info" }],
  visit_conflict: [{ to: "buyer", kind: "info", urgent: true }, { to: "vendor", kind: "info" }],
  priority_rebook_offered: [{ to: "buyer", kind: "info" }],
  visit_reminder_24h: [{ to: "buyer", kind: "inspection_reminder" }, { to: "vendor", kind: "inspection_reminder" }],
  visit_reminder_2h: [{ to: "buyer", kind: "inspection_reminder" }, { to: "vendor", kind: "inspection_reminder" }],
  visit_reminder_1h: [{ to: "buyer", kind: "inspection_reminder" }, { to: "vendor", kind: "inspection_reminder" }],
  visit_reminder_start: [{ to: "buyer", kind: "inspection_reminder" }, { to: "vendor", kind: "inspection_reminder" }],
  visit_reminder_late: [{ to: "buyer", kind: "visit_late" }, { to: "vendor", kind: "visit_late" }],
  dispute_decided: [{ to: "buyer", kind: "info" }, { to: "vendor", kind: "info" }],
  dispute_reopened: [{ to: "buyer", kind: "info" }, { to: "vendor", kind: "info" }],
  payment_refunded: [{ to: "buyer", kind: "info", urgent: true }],
  booking_cancelled: [{ to: "buyer", kind: "info" }, { to: "vendor", kind: "info" }]
};
var BOOKING_WA_TEMPLATE = {
  "payment_due:buyer": { event: "payment_due", name: "askalert_payment_due" },
  "inspection_choice:buyer": { event: "inspection_choice", name: "askalert_inspection_choice" },
  "inspection_choice:vendor": { event: "inspection_choice", name: "askalert_inspection_choice" },
  "job_price_ready:buyer": { event: "job_price_ready", name: "askalert_job_price_ready" },
  "job_price_ready:vendor": { event: "job_price_ready", name: "askalert_job_price_ready" },
  // The vendor's "booking paid" and the buyer's "payment received" reuse the approved pack.
  "booking_paid:vendor": { event: "payment_received_vendor", name: "askalert_payment_received_vendor" },
  "payment_received:buyer": { event: "booking_confirmed", name: "askalert_booking_confirmed" },
  "change_request:buyer": { event: "change_request", name: "askalert_change_request" },
  "job_done_confirm:buyer": { event: "job_done_confirm", name: "askalert_job_done_confirm" },
  "inspection_reminder:buyer": { event: "inspection_reminder", name: "askalert_inspection_reminder" },
  "inspection_reminder:vendor": { event: "inspection_reminder", name: "askalert_inspection_reminder" },
  "inspection_paid:buyer": { event: "inspection_booked", name: "askalert_inspection_fee_receipt" },
  "visit_photo_ready:buyer": { event: "visit_photo_ready", name: "askalert_visit_photo_ready" },
  "visit_late:buyer": { event: "visit_late_buyer", name: "askalert_visit_late_buyer" },
  "visit_late:vendor": { event: "visit_late_vendor", name: "askalert_visit_late_vendor" }
};
var VENDOR_TEMPLATE_COPY = {
  askalert_inspection_reminder: { name: "askalert_inspection_reminder_vendor", event: "inspection_reminder_vendor" },
  askalert_inspection_choice: { name: "askalert_inspection_choice_vendor", event: "inspection_choice_vendor" },
  askalert_job_price_ready: { name: "askalert_job_price_ready_vendor", event: "job_price_ready_vendor" }
};
function bookingTemplateFor(kind, role, approvedVendorCopies) {
  const base2 = BOOKING_WA_TEMPLATE[`${kind}:${role}`] ?? null;
  if (!base2 || role !== "vendor") return base2;
  const copy = VENDOR_TEMPLATE_COPY[base2.name];
  if (!copy) return base2;
  return approvedVendorCopies?.[copy.name] === true ? { event: copy.event, name: copy.name } : null;
}
function bookingRulesFor(eventKey, role) {
  return BOOKING_WA_RULES[eventKey]?.find((r) => r.to === role) ?? null;
}
var BUTTON_TITLE = {
  accept_job_price: "Accept and pay",
  accept_fixed_price: "Accept and pay",
  negotiate_job_price: "Negotiate",
  decline_job_price: "Decline",
  skip_inspection: "Skip inspection",
  no_inspection_needed: "Skip inspection",
  keep_inspection: "Keep inspection",
  agree_skip_inspection: "Agree, ask price",
  send_fixed_price: "Send fixed price",
  vendor_arrive: "Enter visit code",
  mark_visit_done: "Mark visit done",
  mark_viewing_done: "Viewing done",
  confirm_viewing: "I viewed it",
  viewing_not_happened: "It did not happen",
  send_job_price: "Send job price",
  send_job_price_form: "Send job price",
  accept_job_counter: "Accept offer",
  keep_job_price: "Keep my price",
  approve_change: "Approve",
  decline_change: "Decline",
  cancel_change_request: "Cancel request",
  confirm_job_done: "Confirm done",
  report_issue: "Report issue",
  start_job: "Start job",
  mark_job_done: "Mark done",
  raise_extra_work: "Extra work",
  reschedule: "Reschedule",
  accept_visit_change: "Accept new time",
  decline_visit_change: "Keep current time",
  buyer_ready: "I am ready",
  rate_vendor: "Rate vendor"
};
var PAY_KEYS = /* @__PURE__ */ new Set(["pay_inspection_fee", "pay_balance", "pay_service", "pay_change_order"]);
function buttonTitle(action) {
  if (PAY_KEYS.has(action.key)) {
    return `Pay ${money(action.amount_minor)}`.slice(0, 20);
  }
  return (BUTTON_TITLE[action.key] ?? secondaryLabel(action)).slice(0, 20);
}
function waActions(plan) {
  const next = plan.next_action;
  if (!next) return [];
  const out = [];
  const actionable = (a) => (
    // The check-in button goes out with the reminders, before the window opens; the server answers an early tap.
    (!a.disabled || a.key === "vendor_arrive") && !a.key.startsWith("waiting_") && a.key !== "vendor_in_service" && a.key !== "payout_status" && !a.key.startsWith("booking_") && a.key !== "extra_work_pending" && a.key !== "confirm_or_dispute" && ![
      "set_visit_time",
      "propose_reschedule",
      "cancel_visit",
      "withdraw_visit_change",
      "vendor_confirm_visit",
      // The itemised price and requests to change it are typed in the app.
      "revise_job_quote",
      "request_quote_changes",
      "remind_vendor_price",
      "report_no_price",
      "report_inspection_not_done",
      "viewing_not_happened"
    ].includes(a.key)
  );
  const containers = /* @__PURE__ */ new Set([
    "respond_skip_request",
    "respond_fixed_price",
    "respond_to_job_counter",
    "respond_change_request",
    "confirm_or_dispute",
    "vendor_in_service",
    "respond_visit_change"
  ]);
  if (actionable(next) && !containers.has(next.key)) out.push(next);
  for (const s of next.secondary ?? []) if (actionable(s)) out.push(s);
  return out.slice(0, 3);
}
function breakdownLines(plan, next) {
  const out = [];
  if (!next) return out;
  if (["accept_job_price", "pay_balance"].includes(next.key) && plan.job_price_minor) {
    out.push(`Job price: ${money(plan.job_price_minor)}`);
    if ((plan.credited_fee_minor ?? 0) > 0) out.push(`Your inspection fee, credited: -${money(plan.credited_fee_minor)}`);
    out.push(`You pay: ${money(next.amount_minor ?? plan.balance_minor)}`);
  }
  return out;
}
function recipientEvent(plan, event) {
  const own = plan.timeline?.find((e) => e.id === event.id);
  return own?.meta ? { ...event, meta: own.meta } : event;
}
function recipientAmountMinor(plan, event, role) {
  const total = role === "buyer" ? recipientEvent(plan, event).meta?.paid_total_minor : void 0;
  return typeof total === "number" ? total : event.amount_minor ?? null;
}
function composeBookingMessage(input) {
  const { plan, role, vendorName } = input;
  const event = recipientEvent(plan, input.event);
  const headline = eventLine({ ...event, event_key: input.eventKey }, role, vendorName ?? void 0);
  const next = plan.next_action;
  const photoOnly = role === "vendor" && PHOTO_EVENTS.has(input.eventKey);
  const copy = next && !photoOnly ? actionCopy(plan, next) : null;
  const actions = photoOnly ? [] : waActions(plan);
  const lines = [];
  const showsArrivalCode = role === "buyer" && Boolean(plan.arrival_code) && plan.current_stage === "visit" && ARRIVAL_CODE_EVENTS.has(input.eventKey);
  if (input.serviceName) lines.push(serviceHeadline([{ name: input.serviceName, quantity: 1 }], input.serviceName));
  lines.push(headline);
  if (input.eventKey === "visit_photo_requested" && role === "vendor") {
    lines.push("", "Open the booking in AskAlert and take the photo there. It cannot be sent in this chat.");
    lines.push(`${input.appUrl.replace(/\/$/, "")}${webLinks.vendor.booking(plan.booking_id)}`);
  }
  if (copy && next) {
    const breakdown = breakdownLines(plan, next);
    if (breakdown.length > 0) lines.push("", ...breakdown);
    else if (copy.title && !headline.includes(copy.title)) lines.push("", copy.title);
    if (next.key === "vendor_arrive") lines.push("When you arrive, tap Enter visit code and send the buyer's 4-digit code.");
    else if (copy.body && !(showsArrivalCode && /arrival code/i.test(copy.body))) lines.push(copy.body);
  }
  if (showsArrivalCode) {
    lines.push("", `Arrival code: ${plan.arrival_code}. Give it to the vendor when they arrive.`);
  }
  return { body: lines.join("\n"), actions, infoOnly: actions.length === 0 };
}
var PHOTO_EVENTS = /* @__PURE__ */ new Set(["visit_photo_requested"]);
var ARRIVAL_CODE_EVENTS = /* @__PURE__ */ new Set(["inspection_fee_paid", "visit_reminder_24h", "visit_reminder_2h", "visit_reminder_1h", "visit_reminder_start"]);
function decideBookingDelivery(input) {
  if (input.optedOutAt) return { action: "skip", reason: "opted_out" };
  const now = new Date(input.nowMs ?? Date.now());
  const at = input.quietHours && !input.urgent ? input.quietEndsAt ?? nextQuietHoursEnd(now) : now;
  const held = at > now ? { notBefore: at.toISOString() } : {};
  if (isWithinCustomerCareWindow(input.lastInboundAt, at)) {
    return { action: "interactive", ...held };
  }
  const template = bookingTemplateFor(input.kind, input.role, input.approvedVendorCopies);
  if (!template) return { action: "no_template", ...held };
  return { action: "template", ...template, ...held };
}
function bookingTemplateValues(input) {
  const vendorFirst = (input.vendorName ?? "Your vendor").split(" ")[0] ?? "Your vendor";
  const amount = money(input.amountMinor ?? input.plan.next_action?.amount_minor ?? input.plan.job_price_minor ?? 0);
  const base2 = {
    name: (input.firstName ?? "there").slice(0, 40),
    service: (input.serviceName ?? "your job").slice(0, 40),
    vendor_first_name: vendorFirst.slice(0, 40),
    amount: amount.slice(0, 40)
  };
  const ref = `BK-${input.plan.booking_id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
  if (input.kind === "booking_paid") return { booking_ref: ref, amount: base2.amount };
  if (input.kind === "visit_photo_ready") {
    return { name: base2.name, vendor_first_name: base2.vendor_first_name, service: base2.service, booking_ref: ref };
  }
  if (input.kind === "inspection_paid") {
    const at = input.visitAt ? new Date(input.visitAt) : null;
    const day = at ? at.toLocaleDateString("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" }) : "";
    const time = at ? at.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" }) : "";
    return {
      name: base2.name,
      amount: base2.amount,
      booking_ref: ref,
      service: base2.service,
      vendor_first_name: base2.vendor_first_name,
      visit_when: at ? `${day} at ${time}` : "a time to be agreed with the vendor",
      // The newer text says "Visit: ...", so it needs other words when no time is set.
      visit: at ? `${day} at ${time}` : "to be agreed with the vendor"
    };
  }
  if (input.kind === "visit_late") {
    const at = input.visitAt ? new Date(input.visitAt) : null;
    return {
      name: base2.name,
      vendor_first_name: base2.vendor_first_name,
      service: base2.service,
      visit_time: at ? at.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" }) : "the agreed time"
    };
  }
  if (input.kind === "inspection_reminder" || input.kind === "payment_received") {
    const when = input.visitAt ? new Date(input.visitAt) : null;
    if (input.kind === "payment_received") {
      return {
        name: base2.name,
        booking_ref: ref,
        service: base2.service,
        // This is the payment for the job, not the visit: the visit date is never shown as the job date.
        date: "the date you agree with the vendor",
        location: "Lagos"
      };
    }
    return {
      ...base2,
      visit_date: when ? when.toLocaleDateString("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" }) : "soon",
      visit_time: when ? when.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" }) : "the agreed time"
    };
  }
  return base2;
}
function bookingInteractivePayload(input) {
  const common = {
    channel: "whatsapp",
    bookingId: input.bookingId,
    bookingEventId: input.eventId,
    ...input.templateName ? {
      // Used by the worker only if the 24-hour window has closed by send time.
      templateName: input.templateName,
      notificationEvent: input.templateEvent,
      templateValues: input.templateValues ?? {},
      ...input.templateButtonValue ? { templateButtonValue: input.templateButtonValue } : {}
    } : {}
  };
  if (input.buttons.length === 0) {
    return { ...common, kind: "text", body: input.body };
  }
  return { ...common, kind: "buttons", body: input.body, buttons: input.buttons.slice(0, 3) };
}

// packages/channels/src/whatsapp/vendor-alert-wa.ts
var TEMPLATE = {
  bank_changed: { event: "bank_changed", name: "askalert_bank_changed" }
};
function decideVendorAlertDelivery(input) {
  if (!input.identityId) return { action: "skip", reason: "no_whatsapp" };
  if (input.optedOutAt) return { action: "skip", reason: "opted_out" };
  return { action: "send" };
}
function vendorAlertValues(kind, input) {
  const name = (input.firstName ?? "there").slice(0, 40);
  if (kind === "bank_changed") {
    const digits2 = (input.last4 ?? "").replace(/\D/g, "").slice(-4);
    return { name, last4: digits2 || "----", until: (input.until ?? "further notice").slice(0, 40) };
  }
  return { name };
}
function vendorAlertTemplatePayload(input) {
  const t = TEMPLATE[input.kind];
  return {
    channel: "whatsapp",
    kind: "template",
    templateName: t.name,
    notificationEvent: t.event,
    templateValues: input.values,
    vendorAlertId: input.alertId
  };
}
export {
  BOOKING_BUTTON_TTL_MS,
  META_TEMPLATE_FIELDS,
  allowlistPhones,
  bookingInteractivePayload,
  bookingRulesFor,
  bookingTemplateFor,
  bookingTemplateValues,
  buildBuyerQuoteCardPayload,
  buildCtaUrlMessage,
  buildTemplateComponents,
  buildTemplateMessage,
  buildTextMessage,
  buttonTitle,
  buyerQuoteOutboxPayload,
  collectMetaTemplates,
  composeBookingMessage,
  decideBookingDelivery,
  decideBuyerQuoteDelivery,
  decideSendGate,
  decideVendorAlertDelivery,
  getPhoneNumberHealth,
  ingestInboundMedia,
  isAllowlisted,
  isHeldByQuietHours,
  isInQuietHours,
  isUsernameAccountKey,
  isWithinCustomerCareWindow,
  lintTemplateContent,
  mapWhatsAppError,
  nextQuietHoursEnd,
  parseAllowlist,
  parseAskQuestionButtonReply,
  parseGraphPhoneHealth,
  parseLiveTemplates,
  parseMetaTemplateSync,
  parseReplyMode,
  planTemplateTestSend,
  postWhatsAppGraph,
  processWhatsAppOutboxBatch,
  reactToStatusEvent,
  recipientAmountMinor,
  renderTemplateText,
  resolveTemplateWithFallback,
  routeWhatsAppNotification,
  safeOutboundFilename,
  sanitizeTemplateVariable,
  signBookingButton,
  unregisteredTemplateNames,
  uploadWhatsAppMedia,
  usernameAccountKey,
  vendorAlertTemplatePayload,
  vendorAlertValues
};
