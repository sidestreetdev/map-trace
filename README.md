# map-trace

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
  <img src="assets/logo-light.svg" alt="map-trace street sign" height="200">
</picture>

Trace lines on a satellite map and measure them. map-trace shows the length of every trace, and the area in acres
when a trace closes into a ring. Divide a ring into sections, such as a property into fields, and a shared fence
counts once.

## Run it

You need Docker with Docker Compose.

```sh
make up      # build and start; open http://localhost:8080
make down    # stop; saved traces stay
```

To use another port, run `make up WEB_PORT=9000`. Run `make help` to see every target, including `make clean`, which deletes all saved traces.

## Learn more

- [Using map-trace](docs/using.md): drawing, selecting, groups, sorting, and sections.
- [Rules for rings and sections](docs/rules.md): when a trace counts as closed, and what dividers may do.
- [Design choices](docs/design.md): the map, the math, and the stack.
- [API and configuration](docs/api.md): endpoints and environment variables.
- [Development](docs/development.md): tests and project layout.

## License

[Apache-2.0](LICENSE).

---

<img src="apps/web/public/side-street-footer.svg" alt="" height="80">

A Side Street project
