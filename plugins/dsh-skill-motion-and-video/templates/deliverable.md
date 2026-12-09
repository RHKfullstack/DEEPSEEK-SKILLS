# Deliverable record - <name>

Fill this in the run directory and keep it beside the spec. A report that cannot fill these
rows is not a finished deliverable.

## 1. Medium decision (before any code or ffmpeg command)

- Chosen: <ui-transition | component-animation | rendered-file | gif | title-card | loop | capture>
- Why this and not the others: <one sentence per rejected medium>
- Destination: <where it plays: page slot, social feed, file the owner opens, ...>
- Duration / aspect decided by: <owner | destination spec | existing component>

## 2. Spec and gate

- Spec: <path to media-spec.json or motion-spec.json>
- Gate: `python <skill-base>/scripts/motion_video_gate.py <media|motion> --spec <path>`
- Exit: <0 | 1 | 2>
- Output (paste the real run, not a summary):

```
<paste>
```

## 3. UI motion only

- CSS file read by the gate: <path>
- Properties: <transform / opacity / declared extra>
- Durations: enter <ms>, exit <ms>, stagger <ms>
- Reduced motion: <path and the block that disables travel>
- The one moving element in this view: <name it>
- Mid-motion screenshot: <path shown in the reply>

## 4. Rendered file only

- File: <path>, <bytes>, <duration> s, <width>x<height>, <codec>, <fps>
- Audio: <none | codec, sample rate, measured LUFS, true peak>
- Faststart: <moov before mdat | not applicable>
- Black/frozen: <longest black s, longest freeze s or "not declared">
- Three frames (0%, mid, last): <paths>
- Frame shown in the reply: <embed or path>

## 5. What remains human judgement

- The first two seconds show the thing: <yes/no, what is on frame 0>
- The motion means something rather than decorating: <why>
- Captions readable on the brightest and darkest frame: <where checked>
- The end frame is the result, not a fade: <describe>
- Layout stability: <before/after at the narrowest supported width, screenshot paths>
- Scroll: <not hijacked | scroll-linked with this reason and property>

## 6. UNAVAILABLE

- <item> - <the exact command or owner action that would produce it>

No row may say "looks good". A row states a path, a number, or UNAVAILABLE.
