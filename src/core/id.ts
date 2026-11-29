let counter = 0;
export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 1296;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36).padStart(2, '0')}${Math.floor(Math.random() * 46656).toString(36)}`;
}
