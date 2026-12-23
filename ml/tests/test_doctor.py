from ripecheck_ml import doctor


def test_missing_node_is_a_warning_not_a_failure(monkeypatch):
    monkeypatch.setattr(doctor.shutil, "which", lambda name: None)
    checks = doctor.check_node()
    assert checks[0].name == "node" and not checks[0].ok and not checks[0].required
    assert "winget" in checks[0].fix or "Node" in checks[0].fix


def test_report_marks_required_failures():
    text, ok = doctor.report(
        [
            doctor.Check("a", True, "fine"),
            doctor.Check("b", False, "broken", "do x"),
            doctor.Check("c", False, "meh", required=False),
        ]
    )
    assert not ok and "[FAIL] b" in text and "fix: do x" in text and "[warn] c" in text


def test_load_approvals_reads_owner_decisions(tmp_path):
    path = tmp_path / "approvals.toml"
    for accepted in (False, True):
        value = str(accepted).lower()
        path.write_text(
            f"hass_license_accepted = {value}\n"
            f"ready_stage_mapping_approved = {value}\n"
            f"gate_thresholds_approved = {value}\n",
            encoding="utf-8",
        )
        a = doctor.load_approvals(path)
        assert a["hass_license_accepted"] is accepted
        assert a["ready_stage_mapping_approved"] is accepted
        assert a["gate_thresholds_approved"] is accepted
