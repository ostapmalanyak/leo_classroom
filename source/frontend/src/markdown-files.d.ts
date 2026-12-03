// angular.json loads `.md` files as text, so importing one gives its contents as a string.
declare module '*.md' {
  const content: string;
  export default content;
}
