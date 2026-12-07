// Font files imported for their URL (issue 1098: preload the faces the first paint needs).
declare module "*.woff2" {
  const src: string;
  export default src;
}
