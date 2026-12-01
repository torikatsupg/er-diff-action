// Direction of dependencies (docs/design/typescript-port.md). Breaking a rule fails `pnpm lint`.
// Every rule is severity 'error': dependency-cruiser exits 0 on warnings.

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'Modules do not import each other in a circle.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'utils-imports-nothing',
      comment: 'src/utils holds helpers without domain knowledge and imports no other module.',
      severity: 'error',
      from: { path: '^src/utils/' },
      to: { path: '^src/(?!utils/)' },
    },
    {
      name: 'schema-is-the-base',
      comment: 'src/schema reads databases into the common shape and knows nothing above it.',
      severity: 'error',
      from: { path: '^src/schema/' },
      to: { path: '^src/(diff|diagram|comment|git|github)/|^src/(run|index)\\.ts$' },
    },
    {
      name: 'diff-sees-only-schema',
      comment: 'src/diff compares schemas; it does not draw, comment or talk to GitHub.',
      severity: 'error',
      from: { path: '^src/diff/' },
      to: { path: '^src/(diagram|comment|git|github)/|^src/(run|index)\\.ts$' },
    },
    {
      name: 'diagram-does-not-do-io',
      comment:
        'src/diagram builds and renders the picture; it does not comment or talk to GitHub or git.',
      severity: 'error',
      from: { path: '^src/diagram/' },
      to: { path: '^src/(comment|git|github)/|^src/(run|index)\\.ts$' },
    },
    {
      name: 'comment-is-text-only',
      comment: 'src/comment builds the comment text and the marker; posting it is src/github.',
      severity: 'error',
      from: { path: '^src/comment/' },
      to: { path: '^src/(diagram|git|github)/|^src/(run|index)\\.ts$' },
    },
    {
      name: 'git-knows-only-files',
      comment:
        'src/git lists and reads files; it does not parse SQL. It may use the schema types for the files it returns.',
      severity: 'error',
      from: { path: '^src/git/' },
      to: {
        path: '^src/(schema|diff|diagram|comment|github)/|^src/(run|index)\\.ts$',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'actions-toolkit-only-in-github',
      comment: 'Only src/github and the entry talk to the GitHub Actions toolkit.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/(github/|run\\.ts$|index\\.ts$)' },
      to: { path: '@actions/' },
    },
    {
      name: 'nothing-imports-the-entry',
      comment: 'src/index.ts and src/run.ts are entries; nothing imports them except index → run.',
      severity: 'error',
      from: { pathNot: '^src/index\\.ts$' },
      to: { path: '^src/(run|index)\\.ts$' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
  },
}
