/** Types for the host-neutral controller runtime. */

import type {Computed} from '../Reactive.js';

export type ControllerCleanup = () => void;
export type ControllerArgs = Record<string, any>;

/** An argument may be a value, a reactive getter or a computed value. */
export type ControllerArg<T> =
  | T
  | (() => T)
  | {readonly value: T};

export type ControllerArgsInput<A> = A extends Record<string, any>
  ? {[K in keyof A]: ControllerArg<A[K]>}
  : A;

export interface ControllerContext<Props = Record<string, any>, Model = any> {
  readonly element: HTMLElement;
  readonly props: Props;
  readonly model: Model | undefined;
  readonly refs: Record<string, Element | undefined>;
  readonly context: Record<string, any>;
  readonly isConnected: boolean;
  effect(fn: () => void, options?: Record<string, any>): ControllerCleanup;
  watch<T>(
    getter: () => T,
    callback: (next: T, previous: T | undefined) => void,
    options?: Record<string, any>
  ): ControllerCleanup;
  /** Computed value disposed with the controller. */
  computed<T>(
    getter: () => T,
    options?: {equals?: (a: T, b: T) => boolean}
  ): Computed<T>;
  /** Runs once on dispose. */
  onCleanup(fn: ControllerCleanup): ControllerCleanup;
  /** Removed on dispose. */
  listen(
    target: EventTarget,
    event: string,
    handler: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ): EventListenerOrEventListenerObject;
}

export interface ControllerInstance {
  dispose?(): void;
  [key: string]: any;
}

/** Host context available as the second `setup(args, ctx)` argument. */
export type ControllerCtx<
  Props = Record<string, any>,
  Model = any
> = ControllerContext<Props, Model>;

export type ControllerResult =
  | void
  | ControllerCleanup
  | (ControllerInstance & { dispose?: () => void });

export type ControllerSetup<
  A = ControllerArgs,
  R = ControllerResult,
  C extends ControllerContext = ControllerContext
> = (args: A, ctx: C) => R;

export interface ControllerDefinition<
  A = ControllerArgs,
  R = ControllerResult,
  C extends ControllerContext = ControllerContext
> {
  setup(args: A, ctx: C): R;
  dispose?(): void;
  [key: string]: any;
}

export type Controller<
  A = ControllerArgs,
  R = ControllerResult,
  C extends ControllerContext = ControllerContext
> = ControllerSetup<A, R, C> | ControllerDefinition<A, R, C>;

export type ControllerReturn<T> =
  T extends (...args: any[]) => infer R
    ? R
    : T extends { setup(...args: any[]): infer R }
      ? R
      : ControllerResult;

export type ControllerArgsOf<T> =
  T extends (args: infer A, ctx: any) => any
    ? ControllerArgsInput<A>
    : T extends { setup(args: infer A, ctx: any): any }
      ? ControllerArgsInput<A>
      : ControllerArgs;

export interface ControllerRecord {
  readonly controller: Controller<any, any, any>;
  readonly instance: ControllerInstance | undefined;
  readonly context: ControllerContext;
  readonly args: ControllerArgs;
  readonly result: unknown;
  readonly disposed: boolean;
}

export interface ControllerRuntimeOptions<
  C extends ControllerContext = ControllerContext
> {
  createContext?(record: ControllerRecord): Omit<C, 'onCleanup' | 'listen'> | object;
  onError?(
    error: unknown,
    phase: 'setup' | 'cleanup' | 'dispose',
    controller: unknown
  ): void;
}

export interface ControllerRuntime<
  C extends ControllerContext = ControllerContext
> {
  add<T extends Controller<any, any, C>>(
    controller: T,
    args?: ControllerArgsOf<T>
  ): ControllerReturn<T> | undefined;
  remove(target: unknown): boolean;
  dispose(target: unknown): boolean;
  disposeAll(): void;
  readonly size: number;
  readonly controllers: readonly Controller<any, any, C>[];
}

export declare function createControllerRuntime<
  C extends ControllerContext = ControllerContext
>(options?: ControllerRuntimeOptions<C>): ControllerRuntime<C>;

export declare function defineController<T extends Controller<any, any, any>>(
  controller: T
): T;

export declare function isController(
  value: unknown
): value is Controller<any, any, any>;
