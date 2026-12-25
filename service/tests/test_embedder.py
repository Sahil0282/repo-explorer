import threading

import embedder


def test_simultaneous_first_requests_share_one_client(monkeypatch):
    made = []
    monkeypatch.setattr(embedder, "_client", None)
    monkeypatch.setattr(embedder.genai, "Client", lambda **_: made.append(1) or object())
    start, handed_out = threading.Barrier(8), []

    def first_request():
        start.wait()
        handed_out.append(embedder.client())

    threads = [threading.Thread(target=first_request) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(made) == 1 and len(set(map(id, handed_out))) == 1
