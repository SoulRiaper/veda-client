/** Types for the host-neutral controller runtime. */

import type {Computed} from '../Reactive.js';

export type ControllerCleanup = () => void;
export type ControllerArgs = Record<string, any>;

type ControllerArg<T> = T | (() => T) | {readonly value: T};
type ControllerArgsInput<A> = A extends Record<string, any>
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

export type ControllerResult =
  | void
  | ControllerCleanup
  | {dispose?(): void; [key: string]: any};

export type ControllerSetup<
  A = ControllerArgs,
  R = ControllerResult,
  C extends ControllerContext = ControllerContext
> = (args: A, ctx: C) => R;

export type Controller<
  A = ControllerArgs,
  R = ControllerResult,
  C extends ControllerContext = ControllerContext
> = ControllerSetup<A, R, C>;

export type ControllerReturn<T> =
  T extends (...args: any[]) => infer R ? R : ControllerResult;

export type ControllerArgsOf<T> =
  T extends (args: infer A, ctx: any) => any
    ? ControllerArgsInput<A>
    : ControllerArgs;

interface ControllerRecord {
  readonly controller: Controller<any, any, any>;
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
  disposeAll(): void;
}

export declare function createControllerRuntime<
  C extends ControllerContext = ControllerContext
>(options?: ControllerRuntimeOptions<C>): ControllerRuntime<C>;

export declare function defineController<T extends Controller<any, any, any>>(
  controller: T
): T;
