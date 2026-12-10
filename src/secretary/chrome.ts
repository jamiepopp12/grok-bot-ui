/** Visible product name. Internal ids and the wake phrase stay as they are. */
export const APP_VISIBLE_NAME = "Popp Bot";

/** A normal desktop window. It does not speak and it does not hand the call back. */
export function secretaryChrome(): {
  transparent: false;
  frame: true;
  alwaysOnTop: false;
  clickThrough: false;
  resizable: true;
  minimizable: true;
  maximizable: true;
  skipTaskbar: false;
  speaks: false;
  handback: false;
} {
  return {
    transparent: false,
    frame: true,
    alwaysOnTop: false,
    clickThrough: false,
    resizable: true,
    minimizable: true,
    maximizable: true,
    skipTaskbar: false,
    speaks: false,
    handback: false,
  };
}
