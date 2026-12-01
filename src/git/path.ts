import { PATH_SEPARATOR } from './const.ts'

export const getBaseName = (path: string) => path.slice(path.lastIndexOf(PATH_SEPARATOR) + 1)
