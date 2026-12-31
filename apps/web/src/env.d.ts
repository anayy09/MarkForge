/** Compiled in by next.config.ts. Declared so they can be read as `process.env.NAME`, the only
 * spelling the bundler is certain to replace. */
declare namespace NodeJS {
  interface ProcessEnv {
    NEXT_PUBLIC_MARKFORGE_ASSETS?: string;
    NEXT_PUBLIC_MARKFORGE_VERSION?: string;
  }
}
