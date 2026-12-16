# TV Remote

A web remote for LG webOS smart TVs. It runs on a computer on your Wi-Fi and works from any phone browser.

## Run

    npm install
    npm start

On Windows you can double-click `start.bat` instead.

1. Turn the TV on. The computer, phone and TV must be on the same network.
2. Open the "Phone (Wi-Fi)" address printed in the terminal.
3. Tap **Search for TVs**, or enter the TV's IP address.
4. Accept the request that appears on the TV (first time only).

## Features

Power, D-pad, volume, channels, playback, touchpad, typing, apps, inputs, number pad.
On a computer: arrow keys, Enter, Backspace (back), Esc (exit), Home, +, -, M and digits.

## Troubleshooting

- **Phone cannot open the page:** allow Node.js on private networks when Windows Firewall asks.
- **TV not found or offline:** enable *LG Connect Apps* / *TV On With Mobile* in the TV's settings.
- **Power on does not work:** enable *Turn on via Wi-Fi* or *Wake on LAN*, and connect once while the TV is on.
- **TV's address keeps changing:** reserve its IP in your router.

## Security

Anyone on your Wi-Fi who opens the page can control the TV. Do not expose the port to the internet.

Not affiliated with or endorsed by LG Electronics.

## License

[MIT](LICENSE)

## Demo

[lg-tv-remote-five.vercel.app](https://lg-tv-remote-five.vercel.app) shows the interface with a simulated TV. It cannot control a real one.
