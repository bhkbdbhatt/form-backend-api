// Architecture boundaries from CONSTRAINTS.md, enforced by `depcruise src`.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular imports in src/ are forbidden.',
      from: { path: '^src' },
      to: { circular: true },
    },
    {
      name: 'services-only-types',
      severity: 'error',
      comment: 'src/services.ts may import only src/types.ts from src/ (CONSTRAINTS.md).',
      from: { path: '^src/services\\.ts$' },
      to: { path: '^src/', pathNot: '^src/types\\.ts$' },
    },
    {
      name: 'utils-no-src-imports',
      severity: 'error',
      comment: 'src/utils.ts must not import from src/ (CONSTRAINTS.md).',
      from: { path: '^src/utils\\.ts$' },
      to: { path: '^src/' },
    },
    {
      name: 'types-no-src-imports',
      severity: 'error',
      comment: 'src/types.ts must not import from src/ (CONSTRAINTS.md).',
      from: { path: '^src/types\\.ts$' },
      to: { path: '^src/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    reporterOptions: {
      dot: { collapsePattern: 'node_modules/(@[^/]+/[^/]+|[^/]+)' },
    },
  },
};
