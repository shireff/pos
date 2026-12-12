# Shared screens

One implementation of each feature domain, rendered by every shell.

A shell (apps/desktop, apps/android, apps/web) keeps only:

- bootstrap: creating the store, the API client config, the platform provider;
- routing: which screen to show for which route;
- platform adapters: secure storage, hardware, filesystem, window controls,
  implementing the interfaces in `../platform`.

Everything else lives here, in a directory named after the domain. The guard in
`../__tests__/feature-parity.test.ts` fails when a domain is implemented in a
shell instead of here, when a domain exists in one shell and not another, or
when a domain is both here and in a shell.
