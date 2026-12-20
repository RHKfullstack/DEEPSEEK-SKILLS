# Sources of the motion and video skill

Part of the `motion-and-video` skill. `<base>` and every other path mean the same as in its SKILL.md.

## Sources

- [MDN - Using CSS animations](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_animations/Using_CSS_animations) - the property set and compositing guidance behind "transform and opacity only".
- [MDN - `prefers-reduced-motion`](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion) - the media query and why removing presence, not slowing it, is the fallback.
- [web.dev - Animations and performance](https://web.dev/articles/animations-guide) - which properties trigger layout and paint, and the 60 fps budget.
- [ffmpeg documentation](https://ffmpeg.org/documentation.html) - the filter graph and the command-line options used above.
- [ffmpeg filters](https://ffmpeg.org/ffmpeg-filters.html) - `xfade`, `acrossfade`, `drawtext`, `palettegen`, `blackdetect`, `freezedetect`, `signalstats`, `ebur128`.
- [ffmpeg formats](https://ffmpeg.org/ffmpeg-formats.html) - `-movflags +faststart` and the MP4 muxer.
- Local verification 2026-12-10: `ffmpeg 8.1-full_build` and `ffprobe` at the WinGet Gyan path;
  `magick 7.1.2-36` (SVG delegate `rsvg-convert` missing, MSVG fallback renders simple SVG); Pillow
  12.3.0; `inkscape`, `svgo`, `rsvg-convert` absent; `convert` resolves to `System32\convert.exe`;
  drawtext without `fontfile` exits `0xC0000005`; `xfade` alone produces a video-only stream;
  `ebur128` measured -14.0 LUFS on a `loudnorm` render; the gate's five failing fixtures exit 1.
