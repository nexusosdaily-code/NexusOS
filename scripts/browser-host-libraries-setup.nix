# Explicit, opt-in test-host setup. Evaluation of browser-host-libraries.nix
# alone does NOT realise its outputs. Build this file only when setup is wanted:
#   nix-build scripts/browser-host-libraries-setup.nix --no-out-link
# Preserve the host's pinned NIX_PATH/NIX_CONFIG; do not pass app credentials.
with import <nixpkgs> {};
runCommand "browser-host-libraries-ready" {
  # JSON preserves Nix string dependency contexts, including split lib outputs.
  # The build therefore realises precisely the outputs referenced by settings.
  settings = builtins.toJSON (import ./browser-host-libraries.nix);
} ''
  mkdir -p "$out"
''
