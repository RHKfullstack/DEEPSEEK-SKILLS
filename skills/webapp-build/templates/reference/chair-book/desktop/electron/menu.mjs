// The application menu. Standard items come from Electron roles, so they behave like the OS expects.
//
// COMMANDS are the app's own menu items. Each one sends its `command` to the screens, and the screens
// handle it with useMenuCommands (src/lib/desktop.ts). Every command must also be reachable on screen
// (a button or a link), because the menu is a shortcut, not the only way in. The gate refuses a command
// the screens never handle. Leave the list empty rather than add an item that does nothing.
//
// Example: { menu: "File", label: "New booking", accelerator: "CmdOrCtrl+N", command: "new-booking" }
export const COMMANDS = [{ menu: "File", label: "New booking", accelerator: "CmdOrCtrl+N", command: "new-booking" }];

export function menuTemplate({ appName, isMac, isPackaged, send, about }) {
  const own = (menu) =>
    COMMANDS.filter((c) => c.menu === menu).map((c) => ({ id: c.command, label: c.label, accelerator: c.accelerator, click: () => send(c.command) }));
  const fileOwn = own("File");
  return [
    ...(isMac ? [{ role: "appMenu" }] : []),
    {
      label: "&File",
      submenu: [...fileOwn, ...(fileOwn.length ? [{ type: "separator" }] : []), isMac ? { role: "close" } : { role: "quit" }],
    },
    { role: "editMenu" },
    {
      label: "&View",
      submenu: [
        ...own("View"),
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        // reload and developer tools exist only while developing; a packaged app never shows them
        ...(isPackaged ? [] : [{ type: "separator" }, { role: "reload" }, { role: "toggleDevTools" }]),
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [...own("Help"), { label: `About ${appName}`, click: about }],
    },
  ];
}
