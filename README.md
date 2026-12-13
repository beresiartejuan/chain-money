<p align="center">
  <img src="docs/images/hero.png" alt="Chain Money: alcancías compartidas con historial inmutable. Dashboard con tres alcancías e historial de movimientos, en tema oscuro." />
</p>

<div align="center">

[![CI](https://github.com/beresiartejuan/chain-money/actions/workflows/ci.yml/badge.svg)](https://github.com/beresiartejuan/chain-money/actions/workflows/ci.yml)
![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)

**[Ver la app en vivo →](https://chainmoney.beresiarte.xyz)**

</div>

**Chain Money** es una aplicación web para llevar las cuentas de **alcancías compartidas**: anotás depósitos y extracciones, invitás a otras personas con un token de un solo uso y el historial queda escrito para siempre. Nada se edita ni se borra, y el balance se **calcula** desde ese historial en lugar de guardarse.

Está pensada para el caso típico de un ahorro compartido (el regalo para mamá, el viaje de a varios, el fondo de la casa), donde una planilla o una nota permite que cualquiera cambie un número sin dejar rastro.

## Qué incluye

- 🔒 **Historial inmutable.** Depósitos, extracciones y resets con autor y fecha. Nadie puede editar ni borrar: además de no existir el endpoint, lo impiden triggers en la base de datos.
- 🪙 **Tokens de un solo uso.** Invitás con un token que se muestra una única vez y solo lo canjean usuarios registrados. Vos elegís si puede ver, registrar movimientos o resetear.
- 🧮 **Balance calculado, nunca almacenado.** Se deriva del historial. El cliente lo sincroniza de forma incremental, pidiendo solo los movimientos nuevos desde el último cursor.
- 🏦 **Hasta 5 alcancías por usuario**, cada una con moneda fija.
- 🛡️ **Sesiones y recuperación sin email.** Cookies httpOnly, rate limit compartido entre instancias (guardado en Turso) y una frase de recuperación cifrada con AES-256-GCM.
- 🎨 **Avatar a partir de texto.** No hay subida de archivos: cada usuario arma su avatar con un texto y un estilo de [DiceBear](https://www.dicebear.com), generado en local sin requests a terceros.

## Capturas

<table>
  <tr>
    <td width="33%"><img src="docs/images/dashboard.png" alt="Dashboard con tres alcancías: balance y moneda de cada una" /></td>
    <td width="33%"><img src="docs/images/box-history.png" alt="Historial de una alcancía: cada movimiento con su autor y su hora, y panel para compartir" /></td>
    <td width="33%"><img src="docs/images/account.png" alt="Mi cuenta: perfil, editor de avatar con ocho estilos y frase de recuperación" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Dashboard</b><br/>todas tus alcancías</sub></td>
    <td align="center"><sub><b>Historial</b><br/>inmutable, con autor y hora</sub></td>
    <td align="center"><sub><b>Mi cuenta</b><br/>perfil, avatar y frase</sub></td>
  </tr>
</table>

## Cómo funciona

1. **Creás una alcancía** con su moneda fija.
2. **Anotás cada movimiento**: monto, contraparte y nota opcionales. Queda registrado con tu nombre y la hora.
3. **Compartís con un token** y definís qué puede hacer quien lo canjee.
4. **El balance se calcula solo**: es la suma exacta del historial, así que nunca puede quedar desfasado.

## Stack

- [Next.js](https://nextjs.org) 16 (App Router) y React 19
- Tailwind CSS v4
- [Drizzle ORM](https://orm.drizzle.team) con Turso (libSQL)
- [DiceBear](https://www.dicebear.com) para los avatares
- Vitest, Biome y pnpm

## Empezar

Requiere Node.js 22 o superior y pnpm.

```bash
pnpm install
cp .env.example .env   # configurar TURSO_DATABASE_URL (file:./local.db para empezar)
pnpm db:migrate
pnpm dev
```

Abrí [http://localhost:3000](http://localhost:3000). Para el detalle de variables de entorno y comandos, mirá [`docs/DEVELOPMENT.md`](./docs/DEVELOPMENT.md).

| Comando | Qué hace |
| --- | --- |
| `pnpm check` | lint, typecheck y tests: lo mismo que corre el CI |
| `pnpm test` | tests con Vitest (usan una base SQLite temporal real) |
| `pnpm lint:fix` | corrige formato y lint con Biome |
| `pnpm db:generate` | genera una migración a partir del schema |

## Documentación

- [`docs/README.md`](./docs/README.md): índice de la documentación.
- [`docs/PRODUCT.md`](./docs/PRODUCT.md): definición de producto y decisiones de diseño.
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md): arquitectura (frontend, backend, flujos de datos).
- [`docs/DATABASE.md`](./docs/DATABASE.md): esquema, migraciones y triggers de inmutabilidad.
- [`docs/DEVELOPMENT.md`](./docs/DEVELOPMENT.md): desarrollo local, tests y convenciones.
- [`tasks/README.md`](./tasks/README.md): plan de tareas y estado de construcción.

## Estado del proyecto

🟢 **Funcional y desplegado.** Queda abierta una tarea del plan ([tasks/README.md](./tasks/README.md)): T079, la verificación de la UI según permisos. La suite tiene más de 700 tests, y el lint, el typecheck y el build corren en cada push.
