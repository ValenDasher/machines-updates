# Actualizaciones de Geometry Dash: Machines

Desde aquí se actualizan **Geometry Dash: Machines** y **Machines Icons**, los mods de
ValenDasher para [Geode](https://geode-sdk.org). Los dos avisan dentro del juego cuando
sale una versión nueva:

- **Geometry Dash: Machines**: en Geode, con el número del botón del menú y su botón celeste.
- **Machines Icons**: en la pantalla de Extensión de Machines.

## Instalar a mano

Descarga el archivo `.geode` de [Releases](https://github.com/ValenDasher/machines-updates/releases)
y ponlo en la carpeta `geode/mods` del juego.

## ¿Es la copia oficial?

Descarga los mods solo de aquí o del [Discord oficial](https://discord.gg/SucMzsz9TM). Una copia de
otra página puede llevar un virus. Para comprobar un archivo antes de instalarlo, en Windows:

```powershell
Get-FileHash .\valendasher.geometrydashmachines.geode
```

El resultado tiene que ser igual a una de las huellas de `official` en [updates.json](updates.json)
(da igual si salen en mayúsculas).

## Archivos

- `updates.json`: la última versión de cada mod, de dónde se descarga y su huella SHA-256.
  El juego no instala un archivo que no coincida con ella. En `official` están las huellas de
  todo lo publicado: si la copia de Machines que tienes no es una de ellas, el mod te avisa.
- `Publicar.cmd`: abre la página para publicar versiones, quitarlas y cambiar el número (solo en el PC de ValenDasher).
