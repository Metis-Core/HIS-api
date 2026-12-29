export const GENERAL_MODULE = 'general';

export const actionModuleOf = (actionUrlColumn: string): string =>
  `COALESCE(NULLIF(split_part(ltrim(split_part(${actionUrlColumn}, '?', 1), '/'), '/', 1), ''), '${GENERAL_MODULE}')`;
