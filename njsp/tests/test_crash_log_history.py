"""`get_crash_log`'s walk through git history, when that history contains merges.

`main` was linear from 2023-02 to 2026-12-11, when a branch was merged with a merge
commit and the daily failed: the walk required every commit to have one parent.
"""
from dataclasses import dataclass
from pathlib import Path

import pytest
from git import Actor, Repo

from njsp import crash_log
from njsp.fauqstats import FAUQStats

ME = Actor('Test', 'test@example.com')


class History:
    """Builds a repo whose commits each set `data/FAUQStats2026.xml`, one minute apart."""
    def __init__(self, path: Path):
        self.repo = Repo.init(path, initial_branch='main')
        self.xml = path / 'data' / 'FAUQStats2026.xml'
        self.xml.parent.mkdir()
        self.n = 0

    def commit(self, name: str, xml: str, parents: list | None = None):
        self.xml.write_text(xml)
        self.repo.index.add([str(self.xml)])
        date = f'2026-12-01T00:{self.n:02d}:00'
        self.n += 1
        return self.repo.index.commit(
            name, parent_commits=parents, author=ME, committer=ME, author_date=date, commit_date=date,
        )


@dataclass
class FakeGithubCommit:
    """`GithubCommit`, backed by a local repo."""
    commit: object

    def __getattr__(self, name):
        return getattr(self.commit, name)

    @property
    def parents(self):
        return [FakeGithubCommit(p) for p in self.commit.parents]

    @property
    def parent(self):
        [parent] = self.parents
        return parent


@pytest.fixture
def steps(monkeypatch):
    """Run the walk, returning its steps: `(commit, previous commit, did the XMLs change)`."""
    def steps(repo: Repo, root: str, github: Repo | None = None):
        out = []

        def record(prv, cur, cur_blobs, log):
            prv_blobs = FAUQStats.blobs(prv.tree)
            changed = {y: b.hexsha for y, b in cur_blobs.items()} != {y: b.hexsha for y, b in prv_blobs.items()}
            out.append((cur.message, prv.message, changed))
            return prv_blobs, {}

        def from_sha(sha):
            if not github:
                raise AssertionError(f'unexpected GitHub request: {sha}')
            return FakeGithubCommit(github.commit(sha))

        monkeypatch.setattr(crash_log, 'get_commit_crash_updates', record)
        monkeypatch.setattr(crash_log.GithubCommit, 'from_sha', staticmethod(from_sha))
        crash_log.get_crash_log(repo=repo, root=root)
        return out

    return steps


@pytest.fixture
def merged(tmp_path):
    """Data updates `v2`, `v3` and `v4` on `main`. A branch starts after `v2`, and merges
    `main` (with `v3`) into itself, as its second parent; then `main` moves to the merge."""
    h = History(tmp_path / 'full')
    root = h.commit('root', 'v1')
    v2 = h.commit('v2', 'v2')
    code1 = h.commit('code 1', 'v2', [v2])
    v3 = h.commit('v3', 'v3', [v2])
    code2 = h.commit('code 2', 'v2', [code1])
    merge = h.commit('merge', 'v3', [code2, v3])
    h.commit('v4', 'v4', [merge])
    return h.repo, root.hexsha


MERGED_STEPS = [
    ('v4', 'merge', True),
    ('merge', 'v3', False),
    ('v3', 'v2', True),
    ('v2', 'root', True),
]


def test_full_clone(merged, steps):
    repo, root = merged
    assert steps(repo, root) == MERGED_STEPS


@pytest.mark.parametrize('depth', [1, 2, 3])
def test_shallow_clone(merged, steps, tmp_path, depth):
    """CI clones at depth 1, and gets the rest from GitHub. At depth 2, the merge is the oldest local commit."""
    repo, root = merged
    shallow = Repo.clone_from(f'file://{repo.working_dir}', tmp_path / 'shallow', depth=depth)
    assert steps(shallow, root, github=repo) == MERGED_STEPS


def test_merge_without_data_changes(tmp_path, steps):
    """If the XMLs are the same on both sides, either leads to every data update. Take the first."""
    h = History(tmp_path / 'full')
    root = h.commit('root', 'v1')
    v2 = h.commit('v2', 'v2')
    code = h.commit('code', 'v2', [v2])
    other = h.commit('other', 'v2', [v2])
    h.commit('merge', 'v2', [code, other])
    assert steps(h.repo, root.hexsha) == [
        ('merge', 'code', False),
        ('code', 'v2', False),
        ('v2', 'root', True),
    ]


def test_merge_that_changes_data(tmp_path, steps):
    """XMLs edited in the merge itself: no one side has their history, so don't guess."""
    h = History(tmp_path / 'full')
    root = h.commit('root', 'v1')
    a = h.commit('a', 'v2a', [root])
    b = h.commit('b', 'v2b', [root])
    h.commit('merge', 'v3', [a, b])
    with pytest.raises(RuntimeError, match='differ from all 2 of its parents'):
        steps(h.repo, root.hexsha)
