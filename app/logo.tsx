export function Logo() {
  return (
    <picture>
      <source srcSet="/logo-dark.svg" media="(prefers-color-scheme: dark)" />
      <img src="/logo-light.svg" alt="" width={88} height={88} />
    </picture>
  );
}
