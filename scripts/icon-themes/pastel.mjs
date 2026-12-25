const back = '<path fill="#7487bf" d="M1 10V5q0-3 3-3h1q2 0 3 2h4q3 0 3 3v3Z"/>'

export default {
  folder: back + '<rect fill="#abbdf1" x="1" y="5" width="14" height="9" rx="3"/>',
  open: back + '<rect fill="#edf2ff" x="3" y="5" width="10" height="6" rx="1"/><path fill="#abbdf1" d="M1 12 0 9q0-2 2-2h12q2 0 2 2l-1 3q-.5 2-3 2H4q-2.5 0-3-2Z"/>',
  file(color, mark) {
    return `<rect fill="#${color}" x="1" y="1" width="14" height="14" rx="4"/><path fill="#34374e" transform="translate(0 -1)" d="${mark}"/>`
  },
}
