#!/usr/bin/env python3
"""
Minimalistic Plugin-Shell with green color scheme
Plugins location: plugins/default/, plugins/xyz/, etc.
Syntax: category /plugin arguments
Example: default /cmd shutdown -s -t 10
        default /powershell Get-Process
"""

import atexit
import difflib
import importlib.util
import os
import shlex
import sys
import traceback
from pathlib import Path
from typing import Any

# Optional readline for history navigation
try:
    import readline
except ImportError:
    try:
        # Windows fallback
        import pyreadline as readline
    except ImportError:
        readline = None

# ANSI color codes - only green
GREEN = "\033[92m"
BOLD_GREEN = "\033[1;92m"
DIM_GREEN = "\033[2;92m"
RESET = "\033[0m"

HISTORY_FILE = Path.home() / ".plugin_shell_history"


class PluginShell:
    def __init__(self, plugin_base_dir="plugins"):
        self.plugins: dict[str, Any] = {}
        self.categories: dict[str, list[str]] = {}
        self.plugin_base_dir = Path(plugin_base_dir)
        self.history = []
        self.aliases = {}
        self._setup_history()
        self.load_all_plugins()

    def _setup_history(self):
        """Setup readline history if available"""
        if readline:
            try:
                readline.read_history_file(str(HISTORY_FILE))
            except FileNotFoundError:
                pass
            atexit.register(readline.write_history_file, str(HISTORY_FILE))

    def load_all_plugins(self):
        """Load all plugins from subdirectories"""
        self.plugins.clear()
        self.categories.clear()

        if not self.plugin_base_dir.exists():
            print(f"{DIM_GREEN}Plugin directory {self.plugin_base_dir} not found, creating...{RESET}")
            self.plugin_base_dir.mkdir(exist_ok=True)
            return

        for category_dir in self.plugin_base_dir.iterdir():
            if category_dir.is_dir():
                self.load_plugins_from_category(category_dir)

    def load_plugins_from_category(self, category_dir: Path):
        """Load all plugins from a category folder"""
        category_name = category_dir.name
        sys.path.insert(0, str(category_dir.parent))

        for plugin_file in category_dir.glob("*.py"):
            if plugin_file.name.startswith("__"):
                continue

            plugin_name = plugin_file.stem
            module_name = f"{category_dir.parent.name}.{category_name}.{plugin_name}"

            try:
                spec = importlib.util.spec_from_file_location(module_name, plugin_file)
                if spec and spec.loader:
                    module = importlib.util.module_from_spec(spec)
                    spec.loader.exec_module(module)

                    # Safer docstring handling
                    doc = getattr(module, "__doc__", "")
                    description = doc.strip() if doc else "No description"

                    plugin_meta = {
                        "name": plugin_name,
                        "category": category_name,
                        "description": description,
                        "version": getattr(module, "__version__", "1.0.0"),
                        "author": getattr(module, "__author__", "Unknown"),
                        "module": module,
                        "path": plugin_file,
                    }

                    if hasattr(module, "main") and callable(module.main):
                        plugin_key = f"{category_name}/{plugin_name}"
                        self.plugins[plugin_key] = plugin_meta

                        if category_name not in self.categories:
                            self.categories[category_name] = []
                        self.categories[category_name].append(plugin_name)

                        print(f"{GREEN}✓ {category_name}/{plugin_name} v{plugin_meta['version']}{RESET}")
                    else:
                        print(f"{DIM_GREEN}⚠ {category_name}/{plugin_name} has no main() function{RESET}")

            except Exception as e:  # noqa: BLE001 - a broken plugin must not end the shell
                print(f"{DIM_GREEN}✗ {category_name}/{plugin_name}: {e}{RESET}")
                traceback.print_exc()

    def parse_command(self, command_line):
        """Parse commands using shlex to handle quotes"""
        try:
            parts = shlex.split(command_line)
        except ValueError as e:
            print(f"{DIM_GREEN}Parse error: {e}{RESET}")
            return None, None, None

        if not parts:
            return None, None, None

        category = parts[0]

        if len(parts) < 2 or not parts[1].startswith("/"):
            print(f"{DIM_GREEN}Syntax: category /plugin [arguments]{RESET}")
            print(f"{DIM_GREEN}Example: default /cmd dir{RESET}")
            return None, None, None

        plugin_name = parts[1][1:]
        args = parts[2:] if len(parts) > 2 else []

        return category, plugin_name, args

    def find_similar_plugins(self, category, plugin_name):
        """Find plugins with similar names using difflib"""
        if category not in self.categories:
            return []
        plugins = self.categories[category]
        matches = difflib.get_close_matches(plugin_name, plugins, n=3, cutoff=0.5)
        return matches

    def execute_plugin(self, category, plugin_name, args):
        """Execute a plugin"""
        plugin_key = f"{category}/{plugin_name}"

        if plugin_key not in self.plugins:
            print(f"{DIM_GREEN}Plugin not found: {category}/{plugin_name}{RESET}")
            similar = self.find_similar_plugins(category, plugin_name)
            if similar:
                print(f"{GREEN}Did you mean?{RESET}")
                for s in similar:
                    print(f"{DIM_GREEN}  /{s}{RESET}")
            else:
                self.show_category_plugins(category)
            return False

        plugin = self.plugins[plugin_key]

        try:
            result = plugin["module"].main(args)
            if result is not None:
                print(f"{GREEN}{result}{RESET}")
            return True
        except Exception as e:  # noqa: BLE001 - a broken plugin must not end the shell
            print(f"{DIM_GREEN}Error in plugin: {e}{RESET}")
            traceback.print_exc()
            return False

    def show_category_plugins(self, category):
        """Show all plugins in a category"""
        if category not in self.categories:
            print(f"{DIM_GREEN}Category '{category}' not found{RESET}")
            return

        print(f"\n{GREEN}Plugins in '{category}':{RESET}")
        print(f"{GREEN}{'-' * 40}{RESET}")
        for plugin_name in sorted(self.categories[category]):
            plugin_key = f"{category}/{plugin_name}"
            if plugin_key in self.plugins:
                meta = self.plugins[plugin_key]
                print(f"{GREEN}  /{plugin_name:12} - {meta['description']}{RESET}")

    def show_help(self):
        """Show help"""
        print(f"\n{GREEN}{'=' * 60}{RESET}")
        print(f"{BOLD_GREEN}  PLUGIN SHELL{RESET}")
        print(f"{GREEN}{'=' * 60}{RESET}")
        print(f"\n{GREEN}SYNTAX:{RESET}")
        print(f"{DIM_GREEN}  category /plugin [arguments]{RESET}")
        print(f"{DIM_GREEN}  (arguments can be quoted){RESET}")
        print(f"\n{GREEN}EXAMPLES:{RESET}")
        print(f"{DIM_GREEN}  default /cmd dir{RESET}")
        print(f"{DIM_GREEN}  default /cmd 'echo \"hello world\"'{RESET}")
        print(f"{DIM_GREEN}  default /powershell Get-Process{RESET}")

        print(f"\n{GREEN}CATEGORIES:{RESET}")
        for category, plugins in self.categories.items():
            print(f"\n  {BOLD_GREEN}{category}:{RESET}")
            for plugin in sorted(plugins)[:3]:
                plugin_key = f"{category}/{plugin}"
                if plugin_key in self.plugins:
                    desc = self.plugins[plugin_key]["description"][:50]
                    print(f"{DIM_GREEN}    /{plugin:12} - {desc}{RESET}")
            if len(plugins) > 3:
                print(f"{DIM_GREEN}    ... and {len(plugins) - 3} more{RESET}")

        print(f"\n{GREEN}COMMANDS:{RESET}")
        print(f"{DIM_GREEN}  help              - Show this help{RESET}")
        print(f"{DIM_GREEN}  plugins           - List all plugins{RESET}")
        print(f"{DIM_GREEN}  reload            - Reload all plugins{RESET}")
        print(f"{DIM_GREEN}  category/         - Show category plugins (e.g., default/){RESET}")
        print(f"{DIM_GREEN}  exit              - Exit shell{RESET}")
        print(f"\n{GREEN}{'=' * 60}{RESET}\n")

    def list_all_plugins(self):
        """List all plugins"""
        print(f"\n{GREEN}{'=' * 60}{RESET}")
        print(f"{BOLD_GREEN}  INSTALLED PLUGINS{RESET}")
        print(f"{GREEN}{'=' * 60}{RESET}")

        for category in sorted(self.categories.keys()):
            print(f"\n  {BOLD_GREEN}{category.upper()}{RESET}")
            print(f"{GREEN}  {'-' * 40}{RESET}")

            for plugin_name in sorted(self.categories[category]):
                plugin_key = f"{category}/{plugin_name}"
                if plugin_key in self.plugins:
                    meta = self.plugins[plugin_key]
                    print(f"{GREEN}  /{plugin_name:15} v{meta['version']}{RESET}")
                    print(f"{DIM_GREEN}    {meta['description']}{RESET}")

    def run(self):
        """Main shell loop"""
        print(f"\n{GREEN}{'=' * 60}{RESET}")
        print(f"{BOLD_GREEN} CENTRAL PROCESS MANAGEMENT INTERFACE{RESET}")
        print(f"{GREEN}{'=' * 60}{RESET}")
        print(f"{DIM_GREEN}  category /plugin [arguments]{RESET}")
        print(f"{DIM_GREEN}  type 'help' for help{RESET}")
        print(f"{GREEN}{'=' * 60}{RESET}\n")

        while True:
            try:
                cwd = os.path.basename(os.getcwd())
                prompt = f"{GREEN}[{cwd}]{RESET}\n{BOLD_GREEN}> {RESET}"

                user_input = input(prompt).strip()

                if not user_input:
                    continue

                self.history.append(user_input)

                if user_input.lower() in ["exit", "quit"]:
                    break
                elif user_input.lower() == "help":
                    self.show_help()
                elif user_input.lower() == "plugins":
                    self.list_all_plugins()
                elif user_input.lower() == "reload":
                    print(f"{GREEN}Reloading plugins...{RESET}")
                    self.load_all_plugins()
                elif user_input.endswith("/"):
                    category = user_input[:-1]
                    self.show_category_plugins(category)
                else:
                    category, plugin_name, args = self.parse_command(user_input)
                    if category and plugin_name:
                        self.execute_plugin(category, plugin_name, args)

            except KeyboardInterrupt:
                print(f"\n{DIM_GREEN}Use 'exit' to quit{RESET}")
            except EOFError:
                break

        print(f"\n{GREEN}Goodbye.{RESET}\n")


if __name__ == "__main__":
    shell = PluginShell()
    shell.run()
