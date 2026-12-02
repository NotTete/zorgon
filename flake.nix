{
  description = "Zorgon — a fast, minimal, read-only Markdown viewer";

  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f (import nixpkgs { inherit system; }));

      version = "0.1.0";
      npmDepsHash = "sha256-STkVdHbwPGWgmHcUqRCRugXp0SyMY5h/BxmoX6efnEs=";

      base16Keys = [
        "base00"
        "base01"
        "base02"
        "base03"
        "base04"
        "base05"
        "base06"
        "base07"
        "base08"
        "base09"
        "base0A"
        "base0B"
        "base0C"
        "base0D"
        "base0E"
        "base0F"
      ];

      runtimeLibs = pkgs: with pkgs; [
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

      buildTools = pkgs: with pkgs; [
        rustc
        cargo
        nodejs
        pkg-config
        wrapGAppsHook3
      ];

      mkFrontend = pkgs: pkgs.buildNpmPackage {
        pname = "zorgon-frontend";
        inherit version;
        src = self;
        inherit npmDepsHash;
        installPhase = ''
          runHook preInstall
          mkdir -p $out
          cp -r dist $out/dist
          runHook postInstall
        '';
      };

      mkFrontendTests = pkgs: pkgs.buildNpmPackage {
        pname = "zorgon-frontend-tests";
        inherit version;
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

      # Build Zorgon, optionally with a config.toml and extra Base16 themes
      # baked into the package. Downstream flakes (dotfiles, etc.) use this to
      # set defaults like theme, fonts, and zoom declaratively:
      #
      #   inputs.zorgon.lib.mkZorgon pkgs {
      #     settings.ui = {
      #       theme = "rose-pine";
      #       font_family = "Inter";
      #       zoom = 1.1;
      #     };
      #     themes.rose-pine = {
      #       variant = "dark";
      #       base00 = "#191724";
      #       # ... base01 through base0F
      #     };
      #   }
      #
      # The generated config is only used as a fallback: an explicit --config
      # argument or an existing $XDG_CONFIG_HOME/zorgon/config.toml wins.
      mkZorgon =
        pkgs:
        {
          settings ? { },
          themes ? { },
        }:
        assert pkgs.lib.all (
          name: builtins.match "[A-Za-z0-9._-]+" name != null
        ) (builtins.attrNames themes);
        assert pkgs.lib.all (
          theme:
          !(builtins.isAttrs theme)
          || pkgs.lib.all (key: builtins.hasAttr key theme) base16Keys
        ) (builtins.attrValues themes);
        let
          lib = pkgs.lib;

          frontend = mkFrontend pkgs;

          zorgon = pkgs.rustPlatform.buildRustPackage {
            pname = "zorgon";
            inherit version;
            src = self;

            cargoRoot = "src-tauri";
            buildAndTestSubdir = "src-tauri";
            cargoLock.lockFile = ./src-tauri/Cargo.lock;
            cargoBuildFlags = [
              "--features"
              "custom-protocol"
            ];

            buildInputs = runtimeLibs pkgs;
            nativeBuildInputs = buildTools pkgs;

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

          configFile = (pkgs.formats.toml { }).generate "zorgon-config.toml" settings;

          # A theme can be a path to an existing YAML file or an attrset with
          # base00..base0F (plus an optional `variant = "dark" | "light"`).
          # The latter is serialized to YAML here, so callers do not need to
          # create a file just to add a scheme.
          themeEntries = lib.mapAttrsToList (
            name: theme:
            {
              inherit name;
              source =
                if builtins.isAttrs theme then
                  pkgs.writeText "${name}.yaml" (lib.generators.toYAML { } theme)
                else
                  theme;
            }
          ) themes;

          # Zorgon loads user themes from a "themes" directory next to the
          # config file, so ship both together in one store path.
          configDir = pkgs.runCommandLocal "zorgon-config" { } ''
            mkdir -p $out/themes
            install -m644 ${configFile} $out/config.toml
            ${lib.concatStringsSep "\n" (
              map (
                theme:
                "install -m644 ${lib.escapeShellArg (toString theme.source)} \"$out/themes/\"${lib.escapeShellArg "${theme.name}.yaml"}"
              ) themeEntries
            )}
          '';

          wrapper = pkgs.writeShellScript "zorgon" ''
            # An explicit --config always wins over the baked-in defaults.
            for arg in "$@"; do
              case "$arg" in
                --config|--config=*) exec ${zorgon}/bin/zorgon "$@" ;;
              esac
            done

            # Preserve user configuration if it exists.
            user_config="''${XDG_CONFIG_HOME:-$HOME/.config}/zorgon/config.toml"
            if [ -f "$user_config" ]; then
              exec ${zorgon}/bin/zorgon "$@"
            fi

            exec ${zorgon}/bin/zorgon --config ${configDir}/config.toml "$@"
          '';

          configured = pkgs.stdenv.mkDerivation {
            pname = "zorgon";
            inherit version;

            dontUnpack = true;

            installPhase = ''
              runHook preInstall

              mkdir -p $out
              cp -r ${zorgon}/. $out/
              chmod -R u+w $out

              install -Dm755 ${wrapper} $out/bin/zorgon

              runHook postInstall
            '';

            meta = zorgon.meta // {
              description = "${zorgon.meta.description} (with baked-in defaults)";
            };
          };
        in
        if settings == { } && themes == { } then zorgon else configured;
    in
    {
      lib.mkZorgon = mkZorgon;

      nixosModules.default =
        { config, lib, pkgs, ... }:
        let
          cfg = config.programs.zorgon;

          package = mkZorgon pkgs {
            settings = lib.recursiveUpdate {
              ui = {
                inherit (cfg) theme fontFamily fontSize monoFont monoSize zoom;
              };
            } cfg.settings;
            inherit (cfg) themes;
          };
        in
        {
          options.programs.zorgon = {
            enable = lib.mkEnableOption "the Zorgon Markdown viewer";

            theme = lib.mkOption {
              type = lib.types.str;
              default = "auto";
              description = ''
                Default Base16 theme. Use "auto" to follow the system
                light/dark preference, a built-in base16-* name, or the name
                of a theme from `themes`.
              '';
            };

            themes = lib.mkOption {
              type = lib.types.attrsOf (
                lib.types.either lib.types.path (lib.types.attrsOf lib.types.str)
              );
              default = { };
              description = ''
                Additional Base16 themes, mapping theme name to either a YAML
                file or an attrset with base00..base0F (and optionally
                `variant = "dark" | "light"`).
              '';
            };

            fontFamily = lib.mkOption {
              type = lib.types.str;
              default = "Inter";
              description = "Proportional font family used for document text.";
            };

            fontSize = lib.mkOption {
              type = lib.types.float;
              default = 16.0;
              description = "Proportional font size.";
            };

            monoFont = lib.mkOption {
              type = lib.types.str;
              default = "JetBrainsMono Nerd Font";
              description = "Monospace font family used for code.";
            };

            monoSize = lib.mkOption {
              type = lib.types.float;
              default = 14.0;
              description = "Monospace font size.";
            };

            zoom = lib.mkOption {
              type = lib.types.float;
              default = 1.0;
              description = "Default page zoom (0.5–4.0).";
            };

            settings = lib.mkOption {
              type = lib.types.attrs;
              default = { };
              description = ''
                Extra Zorgon configuration, merged into the generated
                config.toml. Values here override the dedicated options above.
                See config.example.toml for available sections and keys.
              '';
            };
          };

          config = lib.mkIf cfg.enable {
            environment.systemPackages = [ package ];
          };
        };

      packages = forAllSystems (pkgs: {
        frontend = mkFrontend pkgs;
        zorgon = mkZorgon pkgs { };
        default = mkZorgon pkgs { };
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          buildInputs = runtimeLibs pkgs ++ [ pkgs.graphviz ];
          nativeBuildInputs = buildTools pkgs ++ (with pkgs; [
            rustfmt
            clippy
            nodejs
          ]);
          shellHook = ''
            export PATH="$PWD/node_modules/.bin:$PATH"
            export XDG_DATA_DIRS="${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:''${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
          '';
        };
      });

      checks = forAllSystems (pkgs: {
        default = mkZorgon pkgs { };
        frontend-tests = mkFrontendTests pkgs;
      });
    };
}
