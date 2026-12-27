// Loaded in the head, before first paint, so a saved preference does not flash
try {
  for (const name of ['mode', 'text']) {
    const value = localStorage.getItem(`journal-${name}`)
    if (value) document.documentElement.dataset[name] = value
  }
} catch { /* storage is blocked */ }
