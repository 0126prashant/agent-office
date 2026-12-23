import pytest

from agent_office import config


def test_settings_come_from_the_env_file_and_the_other_projects_key_is_found(tmp_path, monkeypatch):
    for name in ("MUSE_API_KEY", "MUSE_BASE_URL", "SARVAM_API_KEY", "SARVAM_KEY_FILE", "PRICE_IN_USD"):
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
