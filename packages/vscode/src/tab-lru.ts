const MAX = 12;

export class TabLru {
  private readonly uris: string[] = [];

  touch(uri: string): void {
    const index = this.uris.indexOf(uri);
    if (index >= 0) {
      this.uris.splice(index, 1);
    }
    this.uris.unshift(uri);
    if (this.uris.length > MAX) {
      this.uris.pop();
    }
  }

  recent(exclude: string): string[] {
    return this.uris.filter((uri) => uri !== exclude);
  }
}
