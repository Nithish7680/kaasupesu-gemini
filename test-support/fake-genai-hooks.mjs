export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@google/genai') return { url: new URL('./fake-genai.mjs', import.meta.url).href, shortCircuit: true };
  return nextResolve(specifier, context);
}
