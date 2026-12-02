/** The 2.0 window. It does not speak and it does not hand the call back with its own voice. */
export function secretaryChrome(): {
  transparent: true;
  frame: false;
  alwaysOnTop: true;
  clickThrough: true;
  speaks: false;
  handback: false;
} {
  return {
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    clickThrough: true,
    speaks: false,
    handback: false,
  };
}
