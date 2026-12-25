const back = '<path fill="#c48721" d="M1 13V3q0-1 1-1h4l2 2h5q1 0 1 1v8Z"/>'

export default {
  folder: back + '<path fill="#ffc744" d="M1 5h14v8q0 1-1 1H2q-1 0-1-1Z"/>',
  open: back + '<path fill="#fff2cb" d="M2 5h11v6H2z"/><path fill="#ffca49" d="M1 14l2-7h13l-2 7Z"/>',
  file(color, mark) {
    return `<path fill="#${color}" d="M2 1h8l4 4v10H2Z"/><path fill="#fff" opacity=".65" d="M10 1v4h4Z"/><path fill="#fff" d="${mark}"/>`
  },
}
