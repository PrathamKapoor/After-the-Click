// Better Auth's published type surface references the Bun SQLite runtime
// module; the platform only uses Node's built-in SQLite. Declaring the module
// keeps the dependency's types loadable without pulling Bun into the project.
declare module 'bun:sqlite' {
  export class Database {
    constructor(path?: string, options?: { readonly?: boolean });
    prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): { changes: number | bigint } };
    exec(sql: string): void;
    close(): void;
    query(sql: string): unknown;
  }
}
