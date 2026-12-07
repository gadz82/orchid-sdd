# Phase catalog

Each file in this directory defines one phase with YAML front matter. The body is
operator guidance shown by `orchid-sdd phases show <id>`.

Do not edit these files to customize a project. Add or override a phase under
`.orchid/phases/` in the project, then enable, disable or reorder it in
`orchid-sdd.yml` under `lifecycle`.

Default lifecycle:

```text
setup → intent → discovery → assessment → planning → build → logic_review → closure → handover
 G0       G1        G2          G3          G4        G5        G6            G7        G8
```

`code_review` is a subphase inside build. See `docs/reference/lifecycle.md` for
the front-matter fields, configuration and worked examples.
