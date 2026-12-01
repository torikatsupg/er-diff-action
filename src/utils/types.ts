/** Union of the values of a const object, e.g. ValueOf<typeof STATUS>. */
export type ValueOf<T> = T[keyof T]
