{ pkgs, ... }:

let
  version = "0.0.26";

  # Pinned upstream build. Blood has no backward compatibility before 1.0, so
  # move the version and hash together and follow `blood guide upgrading`.
  artifacts = {
    aarch64-darwin = {
      name = "macos-arm64";
      hash = "sha256-0FepiXMal11o2jIqXO5Ua3Lf9aBVOumn3wvzzb4r8Cg=";
    };
  };
  artifact =
    artifacts.${pkgs.stdenv.hostPlatform.system}
      or (throw "Blood is not pinned for ${pkgs.stdenv.hostPlatform.system} yet");

  blood = pkgs.stdenvNoCC.mkDerivation {
    pname = "blood";
    inherit version;
    src = pkgs.fetchurl {
      url = "https://github.com/anomalyco/blood/releases/download/v${version}/blood-${version}-${artifact.name}.tar.gz";
      inherit (artifact) hash;
    };
    sourceRoot = ".";
    dontConfigure = true;
    dontBuild = true;
    dontFixup = true;
    installPhase = ''
      mkdir -p $out/toolchain $out/bin
      cp -R . $out/toolchain/
      chmod +x $out/toolchain/blood
      ln -s ../toolchain/blood $out/bin/blood
    '';
  };
in
{
  packages = [ blood ];

  # The UI package links AppKit and Metal through Apple's own toolchain.
  apple.sdk = null;

  env.BLOOD_TOOLCHAIN_AUTO = "0";
}
