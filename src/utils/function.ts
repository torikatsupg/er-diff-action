export const identity = <T>(value: T) => value

export const always =
  <T>(value: T) =>
  (..._args: readonly unknown[]) =>
    value
