// Preloaded by the tool tests: any network request is a bug and fails loudly before bytes are sent.
globalThis.fetch = async (u) => { throw new Error(`NETWORK USED: ${u}`); };
