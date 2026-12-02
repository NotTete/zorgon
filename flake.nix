{
  description = "Zorgon — a fast, minimal, read-only Markdown viewer";

  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
      lib = pkgs.lib;

      npmDepsHash = "sha256-STkVdHbwPGWgmHcUqRCRugXp0SyMY5h/BxmoX6efnEs=";

      runtimeLibs = with pkgs; [
        webkitgtk_4_1
        gtk3
        libsoup_3
        glib
        pango
        cairo
        gdk-pixbuf
        atk
        openssl
        # GTK's Wayland backend needs the desktop interface schema to compute
        # a valid DPI; without it WebKitGTK gets a negative page zoom.
        gsettings-desktop-schemas
      ];

      nativeBuildInputs = with pkgs; [
        rustc
        cargo
        nodejs
        pkg-config
        wrapGAppsHook3
      ];

      frontend = pkgs.buildNpmPackage {
        pname = "zorgon-frontend";
        version = "0.1.0";
        src = self;
        inherit npmDepsHash;
        installPhase = ''
          runHook preInstall
          mkdir -p $out
          cp -r dist $out/dist
          runHook postInstall
        '';
      };

      frontendTests = pkgs.buildNpmPackage {
        pname = "zorgon-frontend-tests";
        version = "0.1.0";
        src = self;
        inherit npmDepsHash;
        npmBuildScript = "test";
        installPhase = ''
          runHook preInstall
          mkdir -p $out
          touch $out/passed
          runHook postInstall
        '';
      };

      zorgon = pkgs.rustPlatform.buildRustPackage {
        pname = "zorgon";
        version = "0.1.0";
        src = self;

        cargoRoot = "src-tauri";
        buildAndTestSubdir = "src-tauri";
        cargoLock.lockFile = ./src-tauri/Cargo.lock;
        cargoBuildFlags = [
          "--features"
          "custom-protocol"
        ];

        inherit nativeBuildInputs;
        buildInputs = runtimeLibs;

        preBuild = ''
          ln -s ${frontend}/dist dist
        '';

        preFixup = ''
          gappsWrapperArgs+=(
            --prefix PATH : ${lib.makeBinPath [ pkgs.graphviz pkgs.xdg-utils ]}
          )
        '';

        postInstall = ''
          install -Dm644 packaging/zorgon.desktop $out/share/applications/zorgon.desktop
          install -Dm644 packaging/zorgon.svg $out/share/icons/hicolor/scalable/apps/zorgon.svg
        '';

        meta = {
          description = "Minimal read-only Markdown viewer";
          homepage = "https://github.com/NotTete/zorgon";
          license = lib.licenses.mit;
          mainProgram = "zorgon";
          platforms = [ "x86_64-linux" ];
        };
      };
    in
    {
      devShells.${system}.default = pkgs.mkShell {
        buildInputs = runtimeLibs ++ [ pkgs.graphviz ];
        nativeBuildInputs = nativeBuildInputs ++ (with pkgs; [
          rustfmt
          clippy
          nodejs
        ]);
        shellHook = ''
          export PATH="$PWD/node_modules/.bin:$PATH"
          export XDG_DATA_DIRS="${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:''${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
        '';
      };

      packages.${system} = {
        inherit frontend zorgon;
        default = zorgon;
      };

      checks.${system} = {
        default = zorgon;
        frontend-tests = frontendTests;
      };
    };
}
