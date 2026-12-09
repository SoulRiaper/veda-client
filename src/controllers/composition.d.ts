export type ComposeDeclaration<T = any> =
  | (() => T)
  | {
      get(): T;
      options?: {equals?: (a: T, b: T) => boolean};
    };

export type ComposeValues = Record<string, () => any>;

type ComposeValue<D> =
  D extends () => infer R
    ? R
    : D extends {get(): infer R}
      ? R
      : never;

type ValueOutput<V extends ComposeValues> = {
  readonly [K in keyof V]: ReturnType<V[K]>;
};

type ComputedOutput<C extends Record<string, ComposeDeclaration>> = {
  readonly [K in keyof C]: ComposeValue<C[K]>;
};

type ComposeThis<
  V extends ComposeValues,
  C extends Record<string, ComposeDeclaration>,
  A extends Record<string, any>
> = ValueOutput<V> & ComputedOutput<C> & A;

export type ComposeResult<
  V extends ComposeValues,
  C extends Record<string, ComposeDeclaration>,
  A extends Record<string, any>
> = ValueOutput<V> & ComputedOutput<C> & A & {dispose(): void};

/**
 * Build a read-only output over private reactive state.
 *
 * Only `values`, `computed` and `actions` are exposed; state keys are not.
 */
export declare function compose<
  S extends object,
  V extends ComposeValues = {},
  C extends Record<string, ComposeDeclaration> = {},
  A extends Record<string, any> = {}
>(
  state: S,
  output?: {
    values?: V & ThisType<ComposeThis<V, C, A>>;
    computed?: C & ThisType<ComposeThis<V, C, A>>;
    actions?: A & ThisType<ComposeThis<V, C, A>>;
  }
): ComposeResult<V, C, A>;
