# map-trace

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
  <img src="assets/logo-light.svg" alt="map-trace street sign" height="200">
</picture>

Trace lines on a satellite map and measure them. map-trace shows the length of every trace, and the area in acres
when a trace closes into a ring. Divide a ring into sections, such as a property into fields, and a shared fence
counts once.

## Run it

You need Docker with Docker Compose, and `make`.

```sh
make dev        # build and start; open http://127.0.0.1:8081
make dev-down   # stop; the data stays
```

This starts the app with emulators, which are local copies of the login and the database. Log in with one of the
[fake accounts](docs/development.md#fake-accounts). Run `make help` to see every target.

The published site uses Google login and Firestore. To publish your own site, see
[Publish to GitHub Pages](docs/development.md#publish-to-github-pages).

## Learn more

- [User guide](docs/user-guide.md): drawing, selecting, groups, sorting, and sections.
- [Rules for rings and sections](docs/rules.md): when a trace counts as closed, and what dividers may do.
- [Design choices](docs/design.md): the map, the math, and the stack.
- [Development](docs/development.md): tests and project layout.

## License

[Apache-2.0](LICENSE).

---

<img src="apps/web/public/side-street-footer.svg" alt="" height="80">

A Side Street project
