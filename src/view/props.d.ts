export type PropConstructor =
  | StringConstructor
  | NumberConstructor
  | BooleanConstructor
  | ObjectConstructor
  | ArrayConstructor
  | FunctionConstructor
  | (abstract new (...args: any[]) => any);

export interface PropOptions<T = unknown> {
  type?: PropConstructor | readonly PropConstructor[] | null;
  required?: boolean;
  default?: T | (() => T);
  validator?: (value: T, props: Record<string, unknown>) => boolean | string | void;
  coerce?: (value: unknown, props: Record<string, unknown>) => T;
  /** Attribute name, `true` for the kebab-case default, `false` to disable. */
  attribute?: string | boolean;
}

export type PropDeclaration<T = unknown> =
  | PropConstructor
  | readonly PropConstructor[]
  | PropOptions<T>;
export type PropSchema = Record<string, PropDeclaration<any>>;

/**
 * Map a runtime prop constructor to the TypeScript value it represents.
 *
 *   String  -> string        Number -> number      Boolean -> boolean
 *   Object  -> object        Array  -> unknown[]    Function -> (...args) => any
 *   MyClass -> MyClass       (String | Number)[] -> string | number
 */
export type PropValueOfConstructor<C> =
  C extends readonly unknown[]
    ? PropValueOfConstructor<C[number]>
    : C extends StringConstructor
      ? string
      : C extends NumberConstructor
        ? number
        : C extends BooleanConstructor
          ? boolean
          : C extends ObjectConstructor
            ? object
            : C extends ArrayConstructor
              ? unknown[]
              : C extends FunctionConstructor
                ? (...args: any[]) => any
                : C extends abstract new (...args: any[]) => infer Instance
                  ? Instance
                  : unknown;

/** Value type of one declaration: `String`, `{type: Number}`, `[String, Number]`. */
export type PropValue<D> = D extends {type: infer Type}
  ? PropValueOfConstructor<Type>
  : PropValueOfConstructor<D>;

type RequiredKeyOf<D> = D extends {required: true} ? true : false;

/**
 * The props object a schema describes, with `required` and optional members:
 *
 *   defineProps({amount: {type: Number, required: true}, currency: {type: String}})
 *   // => {amount: number; currency?: string}
 */
export type InferProps<S extends PropSchema> = {
  [K in keyof S as RequiredKeyOf<S[K]> extends true ? K : never]: PropValue<S[K]>;
} & {
  [K in keyof S as RequiredKeyOf<S[K]> extends true ? never : K]?: PropValue<S[K]>;
};

/** Declare a prop schema. Returns the schema (used as `static props`). */
export declare function defineProps<const S extends PropSchema>(schema: S): S;

/**
 * Declare a schema and a function component together. The function receives
 * the inferred props type, so both `props.x` inside the body and `<Comp ...>`
 * at the call site are typed:
 *
 *   const Badge = defineProps(
 *     {label: {type: String, required: true}, tone: {type: String, default: 'muted'}},
 *     props => <span>{props.label}</span>,
 *   );
 */
export declare function defineProps<const S extends PropSchema, R>(
  schema: S,
  target: (props: InferProps<S>) => R
): ((props: InferProps<S>) => R) & {props: S};

export declare function setPropsReporter(
  fn: ((message: string, details?: unknown) => void) | null
): void;

export declare function propKey(name: string): string;

/** Report an undeclared prop when a component has a props schema. */
export declare function reportUnknownProp(component: unknown, key: string): void;
