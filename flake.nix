{
  description = "mdview — a fast, minimal, read-only Markdown viewer";

  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
      lib = pkgs.lib;

      npmDepsHash = "sha256-/8BxlddZWvG/D5JO4RNmQlOADnacszdQkckzy+VQs7w=";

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
        pname = "mdview-frontend";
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
        pname = "mdview-frontend-tests";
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

      mdview = pkgs.rustPlatform.buildRustPackage {
        pname = "mdview";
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
          install -Dm644 packaging/mdview.desktop $out/share/applications/mdview.desktop
          install -Dm644 packaging/mdview.svg $out/share/icons/hicolor/scalable/apps/mdview.svg
        '';

        meta = {
          description = "Minimal read-only Markdown viewer";
          homepage = "https://github.com/NotTete/mdview";
          license = lib.licenses.mit;
          mainProgram = "mdview";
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
        inherit frontend mdview;
        default = mdview;
      };

      checks.${system} = {
        default = mdview;
        frontend-tests = frontendTests;
      };
    };
}
