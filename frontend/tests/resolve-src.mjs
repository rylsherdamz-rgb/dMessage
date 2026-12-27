import { registerHooks } from 'node:module';

const src = new URL('../src/', import.meta.url);

/** Lets Node load app modules that use bundler-style imports (`@/x`, `./x`). */
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) return next(new URL(`${specifier.slice(2)}.ts`, src).href, context);
    if (specifier.startsWith('./') && context.parentURL?.startsWith(src.href)) {
      return next(`${specifier}.ts`, context);
    }
    if (specifier === 'next/server') return next('next/server.js', context);
    return next(specifier, context);
  },
});

const store = new Map();
globalThis.localStorage ??= {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
};
