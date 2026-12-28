// The compilers of the documentation samples in src/samples/: Vue's single-file components and
// Solid's JSX. Svelte has its own plugin, React and Angular need none.
import { transformAsync } from '@babel/core';
import solid from 'babel-preset-solid';
import { type Plugin, transformWithOxc } from 'vite';
import { compileScript, parse } from 'vue/compiler-sfc';

export function vueSamples(): Plugin {
  return {
    name: 'vue-samples',
    enforce: 'pre',
    // The flags Vue's bundler build expects from the application's build.
    config: () => ({
      define: {
        __VUE_OPTIONS_API__: 'true',
        __VUE_PROD_DEVTOOLS__: 'false',
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
      },
    }),
    async transform(source, id) {
      if (!id.endsWith('.vue')) return;
      // What an application configures once, so that Vue takes `sb-*` for custom elements.
      const compilerOptions = { isCustomElement: (tag: string) => tag.startsWith('sb-') };
      const { descriptor, errors } = parse(source, {
        filename: id,
        templateParseOptions: compilerOptions,
      });
      if (errors.length > 0) throw errors[0];
      const { content } = compileScript(descriptor, {
        id,
        inlineTemplate: true,
        templateOptions: { compilerOptions },
      });
      return transformWithOxc(content, `${id}.ts`);
    },
  };
}

export function solidSamples(): Plugin {
  return {
    name: 'solid-samples',
    enforce: 'pre',
    async transform(source, id) {
      if (!id.endsWith('/samples/solid.tsx')) return;
      const result = await transformAsync(source, {
        babelrc: false,
        configFile: false,
        filename: id,
        parserOpts: { plugins: ['typescript', 'jsx'] },
        presets: [solid],
      });
      return transformWithOxc(result!.code!, `${id}.ts`);
    },
  };
}
