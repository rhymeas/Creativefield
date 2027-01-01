declare module "virtual:build-stamp" {
  const stamp: {version: string; commit: string};
  export default stamp;
}
