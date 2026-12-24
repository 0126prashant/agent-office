import pytest

from agent_office import config


def test_settings_come_from_the_env_file_and_the_other_projects_key_is_found(tmp_path, monkeypatch):
    for name in ("AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "MUSE_API_KEY", "MUSE_MODEL", "MUSE_BASE_URL", "SARVAM_API_KEY", "SARVAM_KEY_FILE", "PRICE_IN_USD"):
        monkeypatch.delenv(name, raising=False)
    other = tmp_path / "other.env"
    other.write_text('OTHER=1\nexport SARVAM_API_KEY="abc#1"\n')
    monkeypatch.setattr(config, "ENV_FILE", tmp_path / ".env")
    assert config.load_config().api_key == ""
    config.ENV_FILE.write_text(f"# note\nMUSE_API_KEY=k1 # mine\nMUSE_BASE_URL='http://x/'\nSARVAM_API_KEY=\nSARVAM_KEY_FILE={other}\n")
    found = config.load_config()
    assert (found.api_key, found.base_url, found.sarvam_key, found.price_in) == ("k1", "http://x", "abc#1", 0.07)
    monkeypatch.setenv("PRICE_IN_USD", "cheap")
    with pytest.raises(ValueError, match="PRICE_IN_USD"):
        config.load_config()


def test_new_keys_are_saved_without_touching_the_other_lines(tmp_path, monkeypatch):
    for name in ("AI_API_KEY", "MUSE_API_KEY", "USD_TO_INR"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(config, "ENV_FILE", tmp_path / ".env")
    config.ENV_FILE.write_text("# note\nMUSE_API_KEY=old\nAI_API_KEY=\nUSD_TO_INR=88")
    config.save_env({"AI_API_KEY": "new", "AI_MODEL": "m2"})
    assert config.ENV_FILE.read_text() == "# note\nMUSE_API_KEY=old\nAI_API_KEY=new\nUSD_TO_INR=88\nAI_MODEL=m2\n"
    assert config.ENV_FILE.stat().st_mode & 0o077 == 0
    found = config.load_config()
    assert (found.api_key, found.model, found.usd_to_inr) == ("new", "m2", 88)
