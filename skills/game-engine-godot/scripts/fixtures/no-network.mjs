// Preloaded by the tool tests: any request is a bug, because the tool is already on the computer.
globalThis.fetch = async (u) => { throw new Error(`NETWORK USED: ${u}`); };
