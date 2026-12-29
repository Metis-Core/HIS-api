// Postgres LIKE treats \ as the default escape character.
export const escapeLike = (term: string): string =>
  term.replace(/[\\%_]/g, (char) => `\\${char}`);

export const containsPattern = (term: string): string =>
  `%${escapeLike(term)}%`;
