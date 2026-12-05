import nextConfig from "eslint-config-next";

const eslintConfig = [
  ...nextConfig,
  {
    ignores: [
      ".next/**",
      ".cloudflare/**",
      ".open-next/**",
      ".vinext/**",
      ".vercel/**",
      "dist/**",
      "node_modules/**",
      "public/**",
      "logs/**",
    ],
  },
  {
    rules: {
      "@next/next/no-page-custom-font": "off",
      "react/no-unescaped-entities": "off",
    },
  },
];

export default eslintConfig;
