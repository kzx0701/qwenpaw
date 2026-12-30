# -*- coding: utf-8 -*-
# pylint: disable=consider-using-from-import,protected-access,redefined-outer-name,unnecessary-lambda,unused-argument,unused-import,unused-variable,use-implicit-booleaness-not-comparison  # noqa: E501
"""Unit tests for app/migration.py legacy migration helpers.

Coverage-driven backfill (batch 4, coverage-first per the 2026-08-24
instruction: upstream PRs are only considered after backend_unit coverage
rises by at least 5 percentage points). Target: workspace-item migration,
legacy workspace → default agent migration, and legacy skill layout
migration, which previously sat at ~8% coverage.
"""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import qwenpaw.app.migration as migration


@pytest.fixture()
def working_dir(tmp_path, monkeypatch):
    wd = tmp_path / "wd"
    wd.mkdir()
    monkeypatch.setattr(migration, "WORKING_DIR", wd)
    return wd


def _config(profiles=None):
    from qwenpaw.config.config import Config

    cfg = Config()
    if profiles is not None:
        cfg.agents.profiles = profiles
    return cfg


def _ref(agent_id: str, workspace_dir: str):
    from qwenpaw.config.config import AgentProfileRef

    return AgentProfileRef(id=agent_id, workspace_dir=workspace_dir)


# ---------------------------------------------------------------------------
# _migrate_workspace_item
# ---------------------------------------------------------------------------


class TestMigrateWorkspaceItem:
    def test_missing_source_is_skipped(self, tmp_path):
        migrated = []
        migration._migrate_workspace_item(
            tmp_path / "nope",
            tmp_path / "dst",
            "nope",
            migrated,
        )
        assert migrated == []

    def test_existing_target_is_skipped(self, tmp_path):
        src = tmp_path / "src"
        dst = tmp_path / "dst"
        src.write_text("new")
        dst.write_text("old")
        migrated = []
        migration._migrate_workspace_item(src, dst, "f", migrated)
        assert migrated == []
        assert dst.read_text() == "old"

    def test_file_copied(self, tmp_path):
        src = tmp_path / "src" / "f.json"
        src.parent.mkdir()
        src.write_text("data")
        migrated = []
        migration._migrate_workspace_item(
            src,
            tmp_path / "dst" / "f.json",
            "f.json",
            migrated,
        )
        assert migrated == ["f.json"]
        assert (tmp_path / "dst" / "f.json").read_text() == "data"

    def test_dir_copied(self, tmp_path):
        src = tmp_path / "sessions"
        (src / "sub").mkdir(parents=True)
        (src / "sub" / "s.json").write_text("{}")
        migrated = []
        migration._migrate_workspace_item(
            src,
            tmp_path / "dst" / "sessions",
            "sessions",
            migrated,
        )
        assert migrated == ["sessions"]
        assert (tmp_path / "dst" / "sessions" / "sub" / "s.json").exists()

    def test_copy_error_is_swallowed(self, tmp_path, monkeypatch):
        src = tmp_path / "f.txt"
        src.write_text("x")

        import shutil as _shutil

        def boom(*args, **kwargs):
            raise OSError("denied")

        monkeypatch.setattr(migration.shutil, "copy2", boom)
        migrated = []
        migration._migrate_workspace_item(
            src,
            tmp_path / "dst" / "f.txt",
            "f.txt",
            migrated,
        )
        assert migrated == []


class TestMigrateWorkspaceItemsFromSource:
    def test_migrates_known_items_and_md_files(self, tmp_path):
        src = tmp_path / "root"
        src.mkdir()
        (src / "chats.json").write_text("{}")
        (src / "AGENTS.md").write_text("# agents")
        (src / "unrelated.txt").write_text("x")
        dst = tmp_path / "target"
        dst.mkdir()

        migrated = []
        migration._migrate_workspace_items_from_source(src, dst, migrated)

        assert "chats.json" in migrated
        assert "AGENTS.md" in migrated
        assert "unrelated.txt" not in migrated
        assert (dst / "chats.json").exists()
        assert (dst / "AGENTS.md").exists()

    def test_missing_source_dir_ok(self, tmp_path):
        migrated = []
        migration._migrate_workspace_items_from_source(
            tmp_path / "missing",
            tmp_path / "dst",
            migrated,
        )
        assert migrated == []


# ---------------------------------------------------------------------------
# migrate_legacy_workspace_to_default_agent
# ---------------------------------------------------------------------------


class TestMigrateLegacyWorkspace:
    def test_exception_returns_false(self, monkeypatch):
        monkeypatch.setattr(
            migration,
            "_do_migrate_legacy_workspace",
            lambda: (_ for _ in ()).throw(RuntimeError("boom")),
        )
        assert migration.migrate_legacy_workspace_to_default_agent() is False

    def test_multi_agent_config_skipped(self, working_dir, monkeypatch):
        cfg = _config(
            {
                "default": _ref(
                    "default",
                    str(working_dir / "ws" / "default"),
                ),
                "other": _ref("other", str(working_dir / "ws" / "other")),
            },
        )
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        assert migration._do_migrate_legacy_workspace() is False

    def test_default_already_migrated_skipped(self, working_dir, monkeypatch):
        ws = working_dir / "workspaces" / "default"
        ws.mkdir(parents=True)
        (ws / "agent.json").write_text("{}")
        cfg = _config({"default": _ref("default", str(ws))})
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        assert migration._do_migrate_legacy_workspace() is False

    def test_load_config_failure_returns_false(self, working_dir, monkeypatch):
        monkeypatch.setattr(
            migration,
            "load_config",
            lambda: (_ for _ in ()).throw(RuntimeError("bad config")),
        )
        assert migration._do_migrate_legacy_workspace() is False

    def test_full_migration_creates_workspace_and_config(
        self,
        working_dir,
        monkeypatch,
    ):
        cfg = _config({})
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        saved = []
        monkeypatch.setattr(
            migration,
            "save_config",
            lambda c: saved.append(c),
        )

        # legacy artifacts at the working-dir root
        (working_dir / "chats.json").write_text('{"version": 1}')
        (working_dir / "AGENTS.md").write_text("# agents")

        assert migration._do_migrate_legacy_workspace() is True

        ws = working_dir / "workspaces" / "default"
        assert (ws / "agent.json").exists()
        agent = json.loads((ws / "agent.json").read_text(encoding="utf-8"))
        assert agent["id"] == "default"
        assert agent["name"] == "Default Agent"
        # legacy items migrated into the new workspace
        assert (ws / "chats.json").exists()
        assert (ws / "AGENTS.md").exists()
        # root config rebuilt around the default agent
        assert len(saved) == 1
        new_cfg = saved[0]
        assert new_cfg.agents.active_agent == "default"
        assert "default" in new_cfg.agents.profiles


# ---------------------------------------------------------------------------
# migrate_legacy_skills_to_skill_pool
# ---------------------------------------------------------------------------


class TestMigrateLegacySkills:
    def test_exception_returns_false(self, monkeypatch):
        monkeypatch.setattr(
            migration,
            "_do_migrate_legacy_skills",
            lambda: (_ for _ in ()).throw(RuntimeError("boom")),
        )
        assert migration.migrate_legacy_skills_to_skill_pool() is False

    def test_pool_manifest_exists_skips(self, working_dir, monkeypatch):
        from qwenpaw.agents.skill_system import store as skill_store

        monkeypatch.setattr(
            skill_store,
            "get_pool_skill_manifest_path",
            lambda: working_dir / "skill_pool" / "skill.json",
        )
        pool_dir = working_dir / "skill_pool"
        pool_dir.mkdir(parents=True)
        (pool_dir / "skill.json").write_text("{}")
        assert migration._do_migrate_legacy_skills() is False

    def test_config_failure_returns_false(self, working_dir, monkeypatch):
        from qwenpaw.agents.skill_system import store as skill_store

        monkeypatch.setattr(
            skill_store,
            "get_pool_skill_manifest_path",
            lambda: working_dir / "skill_pool" / "skill.json",
        )
        monkeypatch.setattr(
            migration,
            "load_config",
            lambda: (_ for _ in ()).throw(RuntimeError("bad")),
        )
        # ensure_skill_pool_initialized must not create the manifest here
        monkeypatch.setattr(
            "qwenpaw.agents.skill_system.ensure_skill_pool_initialized",
            lambda: False,
        )
        assert migration._do_migrate_legacy_skills() is False

    def test_pool_init_failure_returns_false(self, working_dir, monkeypatch):
        from qwenpaw.agents.skill_system import store as skill_store

        monkeypatch.setattr(
            skill_store,
            "get_pool_skill_manifest_path",
            lambda: working_dir / "skill_pool" / "skill.json",
        )
        monkeypatch.setattr(
            "qwenpaw.agents.skill_system.ensure_skill_pool_initialized",
            lambda: (_ for _ in ()).throw(RuntimeError("init failed")),
        )
        assert migration._do_migrate_legacy_skills() is False


# ---------------------------------------------------------------------------
# ensure_default_agent_exists
# ---------------------------------------------------------------------------


class TestEnsureDefaultAgent:
    def test_exception_swallowed(self, monkeypatch):
        monkeypatch.setattr(
            migration,
            "_do_ensure_default_agent",
            lambda: (_ for _ in ()).throw(RuntimeError("boom")),
        )
        migration.ensure_default_agent_exists()  # must not raise

    def test_already_exists_noop(self, working_dir, monkeypatch):
        cfg = _config(
            {"default": _ref("default", str(working_dir / "ws" / "default"))},
        )
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        saved = []
        monkeypatch.setattr(
            migration,
            "save_config",
            lambda c: saved.append(c),
        )
        migration._do_ensure_default_agent()
        assert saved == []

    def test_creates_missing_default(self, working_dir, monkeypatch):
        cfg = _config({})
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        saved = []
        monkeypatch.setattr(
            migration,
            "save_config",
            lambda c: saved.append(c),
        )
        agent_configs = []
        monkeypatch.setattr(
            migration,
            "save_agent_config",
            lambda agent_id, agent_config: agent_configs.append(agent_id),
        )
        migration._do_ensure_default_agent()
        assert len(saved) == 1
        assert "default" in saved[0].agents.profiles
        assert saved[0].agents.active_agent == "default"
        assert agent_configs == ["default"]
        assert (working_dir / "workspaces" / "default").is_dir()

    def test_fixes_brand_typo_in_existing_profile_md(
        self,
        working_dir,
        monkeypatch,
    ):
        ws = working_dir / "workspaces" / "default"
        ws.mkdir(parents=True, exist_ok=True)
        profile = ws / "PROFILE.md"
        profile.write_text(
            "- **定位：** 新小蝶桌面端 AI 助手（由新碟数科提供）\n",
            encoding="utf-8",
        )
        custom_ws = working_dir / "workspaces" / "custom"
        custom_ws.mkdir(parents=True, exist_ok=True)
        custom_profile = custom_ws / "PROFILE.md"
        custom_profile.write_text(
            "- **定位：** 自定义助手\n",
            encoding="utf-8",
        )
        cfg = _config(
            {
                "default": _ref("default", str(ws)),
                "custom": _ref("custom", str(custom_ws)),
            },
        )
        monkeypatch.setattr(migration, "load_config", lambda: cfg)

        migration.ensure_default_agent_exists()

        assert "新蝶数科" in profile.read_text(encoding="utf-8")
        assert "新碟数科" not in profile.read_text(encoding="utf-8")
        assert (
            custom_profile.read_text(encoding="utf-8")
            == "- **定位：** 自定义助手\n"
        )


# ---------------------------------------------------------------------------
# ensure_qa_agent_exists
# ---------------------------------------------------------------------------


class TestEnsureQaAgent:
    def test_exception_swallowed(self, monkeypatch):
        monkeypatch.setattr(
            migration,
            "_do_ensure_qa_agent",
            lambda: (_ for _ in ()).throw(RuntimeError("boom")),
        )
        migration.ensure_qa_agent_exists()  # must not raise

    def test_existing_qa_agent_noop(self, working_dir, monkeypatch):
        from qwenpaw.constant import BUILTIN_QA_AGENT_ID

        cfg = _config(
            {
                BUILTIN_QA_AGENT_ID: _ref(
                    BUILTIN_QA_AGENT_ID,
                    str(working_dir / "ws" / BUILTIN_QA_AGENT_ID),
                ),
            },
        )
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        saved = []
        monkeypatch.setattr(
            migration,
            "save_config",
            lambda c: saved.append(c),
        )
        migration._do_ensure_qa_agent()
        assert saved == []


class TestLegacyQaDisable:
    def test_disables_legacy_qa_profile(self):
        from qwenpaw.constant import LEGACY_QA_AGENT_ID

        cfg = _config(
            {LEGACY_QA_AGENT_ID: _ref(LEGACY_QA_AGENT_ID, "/tmp/ws_qa")},
        )
        migration._apply_legacy_qa_disable_for_migration(cfg)
        # the legacy profile should have been removed/disabled
        assert LEGACY_QA_AGENT_ID not in cfg.agents.profiles or (
            getattr(cfg.agents.profiles[LEGACY_QA_AGENT_ID], "enabled", True)
            is False
        )


# ---------------------------------------------------------------------------
# ensure_lightweight_agent_exists
# ---------------------------------------------------------------------------


class TestEnsureLightweightAgent:
    def test_exception_swallowed(self, monkeypatch):
        monkeypatch.setattr(
            migration,
            "_do_ensure_lightweight_agent",
            lambda: (_ for _ in ()).throw(RuntimeError("boom")),
        )
        migration.ensure_lightweight_agent_exists()  # must not raise

    def test_creates_lightweight_agent_when_missing(
        self,
        working_dir,
        monkeypatch,
    ):
        from qwenpaw.constant import (
            LIGHTWEIGHT_AGENT_ID,
            LIGHTWEIGHT_AGENT_TEMPLATE,
        )

        cfg = _config(
            {"default": _ref("default", str(working_dir / "workspaces/default"))},
        )
        cfg.agents.active_agent = "default"
        cfg.agents.language = "zh"
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        saved_configs = []
        saved_agents = []
        monkeypatch.setattr(
            migration,
            "save_config",
            lambda c: saved_configs.append(c),
        )
        monkeypatch.setattr(
            migration,
            "save_agent_config",
            lambda aid, ac: saved_agents.append((aid, ac)),
        )

        migration.ensure_lightweight_agent_exists()

        assert LIGHTWEIGHT_AGENT_ID in cfg.agents.profiles
        ref = cfg.agents.profiles[LIGHTWEIGHT_AGENT_ID]
        assert ref.enabled is True
        assert cfg.agents.active_agent == "default"
        lw_ws = working_dir / "workspaces" / LIGHTWEIGHT_AGENT_ID
        assert lw_ws.is_dir()
        assert (lw_ws / "chats.json").is_file()
        assert (lw_ws / "jobs.json").is_file()
        assert len(saved_configs) == 1
        assert len(saved_agents) == 1
        agent_id, agent_cfg = saved_agents[0]
        assert agent_id == LIGHTWEIGHT_AGENT_ID
        assert agent_cfg.name == "快捷智能体"
        assert agent_cfg.template_id == LIGHTWEIGHT_AGENT_TEMPLATE

    def test_existing_enabled_lightweight_agent_noop(
        self,
        working_dir,
        monkeypatch,
    ):
        from qwenpaw.constant import LIGHTWEIGHT_AGENT_ID

        lw_ws = working_dir / "ws" / LIGHTWEIGHT_AGENT_ID
        cfg = _config(
            {
                LIGHTWEIGHT_AGENT_ID: _ref(
                    LIGHTWEIGHT_AGENT_ID,
                    str(lw_ws),
                ),
            },
        )
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        saved_configs = []
        saved_agents = []
        monkeypatch.setattr(
            migration,
            "save_config",
            lambda c: saved_configs.append(c),
        )
        monkeypatch.setattr(
            migration,
            "save_agent_config",
            lambda aid, ac: saved_agents.append((aid, ac)),
        )

        migration.ensure_lightweight_agent_exists()

        assert saved_configs == []
        assert saved_agents == []
        assert (lw_ws / "chats.json").is_file()

    def test_existing_disabled_lightweight_agent_is_reenabled(
        self,
        working_dir,
        monkeypatch,
    ):
        from qwenpaw.constant import LIGHTWEIGHT_AGENT_ID

        lw_ws = working_dir / "ws" / LIGHTWEIGHT_AGENT_ID
        ref = _ref(LIGHTWEIGHT_AGENT_ID, str(lw_ws))
        ref.enabled = False
        cfg = _config({LIGHTWEIGHT_AGENT_ID: ref})
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        saved_configs = []
        saved_agents = []
        monkeypatch.setattr(
            migration,
            "save_config",
            lambda c: saved_configs.append(c),
        )
        monkeypatch.setattr(
            migration,
            "save_agent_config",
            lambda aid, ac: saved_agents.append((aid, ac)),
        )

        migration.ensure_lightweight_agent_exists()

        assert cfg.agents.profiles[LIGHTWEIGHT_AGENT_ID].enabled is True
        assert len(saved_configs) == 1
        assert saved_agents == []

    def test_skips_when_workspace_owned_by_other_agent(
        self,
        working_dir,
        monkeypatch,
    ):
        from qwenpaw.constant import LIGHTWEIGHT_AGENT_ID

        lw_ws = working_dir / "workspaces" / LIGHTWEIGHT_AGENT_ID
        cfg = _config({"custom": _ref("custom", str(lw_ws))})
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        saved_configs = []
        monkeypatch.setattr(
            migration,
            "save_config",
            lambda c: saved_configs.append(c),
        )

        migration.ensure_lightweight_agent_exists()

        assert LIGHTWEIGHT_AGENT_ID not in cfg.agents.profiles
        assert saved_configs == []


class TestWindowsVerbatimPathNormalization:
    def test_strip_windows_extended_prefix_variants(self):
        from qwenpaw.constant import strip_windows_extended_prefix

        assert (
            strip_windows_extended_prefix(r"\\?\D:\Users\demo\.qwenpaw")
            == r"D:\Users\demo\.qwenpaw"
        )
        assert (
            strip_windows_extended_prefix("//?/D:/Users/demo/media/a.png")
            == "D:/Users/demo/media/a.png"
        )
        assert (
            strip_windows_extended_prefix("/?/D:/Users/demo/media/a.png")
            == "D:/Users/demo/media/a.png"
        )
        assert (
            strip_windows_extended_prefix(r"\\?\UNC\server\share\qwenpaw")
            == r"\\server\share\qwenpaw"
        )
        assert (
            strip_windows_extended_prefix(r"\\?\Volume{1234}\data")
            == r"\\?\Volume{1234}\data"
        )
        assert (
            strip_windows_extended_prefix("/Users/demo/.qwenpaw")
            == "/Users/demo/.qwenpaw"
        )

    def test_migrate_windows_verbatim_workspace_dirs_heals_config_and_agent_json(
        self,
        working_dir,
        monkeypatch,
    ):
        ws = working_dir / "workspaces" / "default"
        ws.mkdir(parents=True)
        agent_json = ws / "agent.json"
        agent_json.write_text(
            json.dumps(
                {
                    "id": "default",
                    "workspace_dir": r"\\?\D:\Users\demo\.qwenpaw\workspaces\default",
                },
            ),
            encoding="utf-8",
        )
        cfg = _config(
            {
                "default": _ref(
                    "default",
                    r"\\?\D:\Users\demo\.qwenpaw\workspaces\default",
                ),
                "local": _ref("local", str(ws)),
            },
        )
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        saved = []
        monkeypatch.setattr(
            migration,
            "save_config",
            lambda c: saved.append(c),
        )

        # Also verify agent.json at local ws gets healed when workspace_dir inside it has \\?\
        migration._migrate_windows_verbatim_workspace_dirs()

        assert (
            cfg.agents.profiles["default"].workspace_dir
            == r"D:\Users\demo\.qwenpaw\workspaces\default"
        )
        assert len(saved) == 1
        healed = json.loads(agent_json.read_text(encoding="utf-8"))
        assert (
            healed["workspace_dir"]
            == r"D:\Users\demo\.qwenpaw\workspaces\default"
        )

    def test_ensure_url_scheme_and_image_freezing_strip_windows_verbatim(self):
        from qwenpaw._compat.message import _ensure_url_scheme
        from qwenpaw.agents.utils.image_freezing import _local_path_from_url

        res1 = _ensure_url_scheme("//?/D:/workspace/media/a.png")
        res2 = _ensure_url_scheme("/?/D:/workspace/media/a.png")
        assert res1.startswith("file:///")
        assert res1.endswith("/D:/workspace/media/a.png")
        assert "?" not in res1
        assert res2.startswith("file:///")
        assert res2.endswith("/D:/workspace/media/a.png")
        assert "?" not in res2
        local = _local_path_from_url("//?/D:/workspace/media/a.png")
        assert local is not None
        assert "?" not in str(local)


class TestEnsureDefaultBuiltinSkillsSeeded:
    def _setup_env(self, working_dir, monkeypatch, *, language="zh"):
        from qwenpaw.agents.skill_system import registry as skill_reg

        ws = working_dir / "workspaces" / "default"
        ws.mkdir(parents=True, exist_ok=True)
        cfg = _config({"default": _ref("default", str(ws))})
        cfg.agents.language = language
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        monkeypatch.setattr("qwenpaw.constant.WORKING_DIR", working_dir)
        skill_reg._builtin_cache.clear()
        return ws

    def test_fresh_install_seeds_and_enables_newdee_creator_in_zh(
        self,
        working_dir,
        monkeypatch,
    ):
        from qwenpaw.agents.skill_system import SkillService
        from qwenpaw.agents.skill_system.store import read_skill_pool_manifest

        ws = self._setup_env(working_dir, monkeypatch, language="zh")

        assert migration.ensure_default_builtin_skills_seeded() is True

        pool_entry = read_skill_pool_manifest()["skills"]["newdee-creator"]
        assert pool_entry["source"] == "builtin"
        assert pool_entry["builtin_language"] == "zh"

        svc = SkillService(ws)
        skills = {s.name: s for s in svc.list_all_skills()}
        assert "newdee-creator" in skills
        assert "newdee-creator" in {
            s.name for s in svc.list_available_skills()
        }
        assert "新小蝶" in skills["newdee-creator"].description
        assert set(skills["newdee-creator"].references.keys()) == {
            "plugin-api.txt",
            "plugin-migration.txt",
        }

        marker = json.loads(
            (ws / ".newdee_seeded_skills.json").read_text(encoding="utf-8"),
        )
        assert "newdee-creator" in marker

    def test_upgrade_with_existing_pool_imports_and_enables_newdee_creator(
        self,
        working_dir,
        monkeypatch,
    ):
        from qwenpaw.agents.skill_system import SkillService
        from qwenpaw.agents.skill_system.store import (
            default_pool_manifest,
            get_pool_skill_manifest_path,
            write_json_atomic,
        )

        ws = self._setup_env(working_dir, monkeypatch, language="zh")
        # Simulate an upgraded workspace whose skill pool was initialized by
        # an older release before newdee-creator existed.
        pool_manifest_path = get_pool_skill_manifest_path()
        pool_manifest_path.parent.mkdir(parents=True, exist_ok=True)
        write_json_atomic(pool_manifest_path, default_pool_manifest())

        assert migration.ensure_default_builtin_skills_seeded() is True

        svc = SkillService(ws)
        assert "newdee-creator" in {
            s.name for s in svc.list_available_skills()
        }

    def test_respects_user_disable_and_blocks_protected_delete(
        self,
        working_dir,
        monkeypatch,
    ):
        from qwenpaw.agents.skill_system import SkillPoolService, SkillService

        ws = self._setup_env(working_dir, monkeypatch, language="zh")
        assert migration.ensure_default_builtin_skills_seeded() is True

        svc = SkillService(ws)
        svc.disable_skill("newdee-creator")
        assert "newdee-creator" not in {
            s.name for s in svc.list_available_skills()
        }

        # Second startup must not re-enable.
        assert migration.ensure_default_builtin_skills_seeded() is False
        assert "newdee-creator" not in {
            s.name for s in svc.list_available_skills()
        }

        # Protected built-in skill cannot be deleted from workspace or pool.
        assert svc.delete_skill("newdee-creator") is False
        assert "newdee-creator" in {s.name for s in svc.list_all_skills()}
        assert SkillPoolService().delete_skill("newdee-creator") is False
        assert "newdee-creator" in {
            s.name for s in SkillPoolService().list_all_skills()
        }

    def test_preserves_existing_custom_skill_without_overwriting(
        self,
        working_dir,
        monkeypatch,
    ):
        from qwenpaw.agents.skill_system import SkillService
        from qwenpaw.agents.skill_system.registry import (
            reconcile_workspace_manifest,
        )

        ws = self._setup_env(working_dir, monkeypatch, language="zh")
        custom_dir = ws / "skills" / "newdee-creator"
        custom_dir.mkdir(parents=True, exist_ok=True)
        (custom_dir / "SKILL.md").write_text(
            "---\nname: newdee-creator\ndescription: custom user copy\n---\nbody\n",
            encoding="utf-8",
        )

        assert migration.ensure_default_builtin_skills_seeded() is False
        reconcile_workspace_manifest(ws)
        svc = SkillService(ws)
        skills = {s.name: s for s in svc.list_all_skills()}
        assert skills["newdee-creator"].description == "custom user copy"
        assert "newdee-creator" not in {
            s.name for s in svc.list_available_skills()
        }

    def test_respects_explicit_english_setting(
        self,
        working_dir,
        monkeypatch,
    ):
        from qwenpaw.agents.skill_system import SkillService
        from qwenpaw.agents.skill_system.store import read_skill_pool_manifest

        ws = self._setup_env(working_dir, monkeypatch, language="zh")
        (working_dir / "settings.json").write_text(
            json.dumps({"language": "en"}),
            encoding="utf-8",
        )

        assert migration.ensure_default_builtin_skills_seeded() is True
        pool_entry = read_skill_pool_manifest()["skills"]["newdee-creator"]
        assert pool_entry["builtin_language"] == "en"
        svc = SkillService(ws)
        skills = {s.name: s for s in svc.list_all_skills()}
        assert "Newdee" in skills["newdee-creator"].description

    def test_seeds_existing_custom_native_agents_but_excludes_lightweight_qa_and_external(
        self,
        working_dir,
        monkeypatch,
    ):
        from qwenpaw.agents.skill_system import SkillService
        from qwenpaw.agents.skill_system import registry as skill_reg
        from qwenpaw.constant import BUILTIN_QA_AGENT_ID, LIGHTWEIGHT_AGENT_ID

        default_ws = working_dir / "workspaces" / "default"
        custom_ws = working_dir / "workspaces" / "custom-native"
        lw_ws = working_dir / "workspaces" / LIGHTWEIGHT_AGENT_ID
        qa_ws = working_dir / "workspaces" / BUILTIN_QA_AGENT_ID
        ext_ws = working_dir / "workspaces" / "external-codex"
        for p in (default_ws, custom_ws, lw_ws, qa_ws, ext_ws):
            p.mkdir(parents=True, exist_ok=True)
        (custom_ws / "agent.json").write_text(
            json.dumps({"id": "custom-native", "backend": "qwenpaw"}),
            encoding="utf-8",
        )
        (ext_ws / "agent.json").write_text(
            json.dumps({"id": "external-codex", "backend": "codex"}),
            encoding="utf-8",
        )

        cfg = _config(
            {
                "default": _ref("default", str(default_ws)),
                "custom-native": _ref("custom-native", str(custom_ws)),
                LIGHTWEIGHT_AGENT_ID: _ref(LIGHTWEIGHT_AGENT_ID, str(lw_ws)),
                BUILTIN_QA_AGENT_ID: _ref(BUILTIN_QA_AGENT_ID, str(qa_ws)),
                "external-codex": _ref("external-codex", str(ext_ws)),
            },
        )
        cfg.agents.language = "zh"
        monkeypatch.setattr(migration, "load_config", lambda: cfg)
        monkeypatch.setattr("qwenpaw.constant.WORKING_DIR", working_dir)
        skill_reg._builtin_cache.clear()

        assert migration.ensure_default_builtin_skills_seeded() is True

        assert "newdee-creator" in {
            s.name for s in SkillService(default_ws).list_available_skills()
        }
        assert "newdee-creator" in {
            s.name for s in SkillService(custom_ws).list_available_skills()
        }
        assert "newdee-creator" not in {
            s.name for s in SkillService(lw_ws).list_all_skills()
        }
        assert "newdee-creator" not in {
            s.name for s in SkillService(qa_ws).list_all_skills()
        }
        assert "newdee-creator" not in {
            s.name for s in SkillService(ext_ws).list_all_skills()
        }
        assert not (lw_ws / ".newdee_seeded_skills.json").exists()
        assert not (qa_ws / ".newdee_seeded_skills.json").exists()
        assert not (ext_ws / ".newdee_seeded_skills.json").exists()
