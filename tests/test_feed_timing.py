import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.web.api.flexible import router


app = FastAPI()
app.include_router(router, prefix='/api')
client = TestClient(app)


def lane(offsets=None, **settings):
    return dict(capacity_ml=5, volume_ml=5, speed_hz=30, hold_offsets_seconds=offsets, **settings)


def simulate(lanes, hold=1200, margin=5):
    return client.post('/api/test-automation/timing-simulation', json={
        'lanes': lanes, 'hold_seconds': hold, 'margin_seconds': margin,
    })


def test_four_combinations_and_simultaneous_start():
    response = simulate({'D': lane([600, 900]), 'C': lane([300, 600]), 'B': lane(), 'A': lane()})
    assert response.status_code == 200
    data = response.json()
    assert data['initial_events'] == [
        dict(seconds=0, started=['A', 'B'], completed=[], active=['A', 'B']),
        dict(seconds=100, started=[], completed=['A', 'B'], active=[]),
    ]
    assert [g['hold_starts'] for g in data['groups']] == [
        {'C': 300, 'D': 600}, {'C': 300, 'D': 900}, {'C': 600, 'D': 600}, {'C': 600, 'D': 900},
    ]
    assert data['groups'][2]['hold_events'] == [
        dict(seconds=600, started=['C', 'D'], completed=[], active=['C', 'D']),
        dict(seconds=700, started=[], completed=['C', 'D'], active=[]),
    ]


def test_overlap_with_absent_b_and_initial_completion_barrier():
    data = simulate({'A': lane(), 'C': lane([540]), 'D': lane([600])}).json()
    assert data['groups'][0]['hold_events'] == [
        dict(seconds=540, started=['C'], completed=[], active=['C']),
        dict(seconds=600, started=['D'], completed=[], active=['C', 'D']),
        dict(seconds=640, started=[], completed=['C'], active=['D']),
        dict(seconds=700, started=[], completed=['D'], active=[]),
    ]
    data = simulate({'A': lane(), 'C': {**lane(), 'speed_hz': 60}, 'D': lane([0])}).json()
    assert data['initial_events'][1]['active'] == ['A']
    assert data['initial_events'][-1]['seconds'] == 100
    assert data['groups'][0]['hold_events'][0]['started'] == ['D']
    assert data['groups'][0]['hold_events'][0]['seconds'] == 0


def test_only_d_and_no_delayed_lanes():
    data = simulate({'D': lane()}, hold=0).json()
    assert data['groups'] == [dict(hold_starts={}, hold_events=[])]
    assert data['initial_events'][0]['started'] == ['D']


@pytest.mark.parametrize('lanes', [
    {}, {'A': lane([0])}, {'E': lane()}, {'C': lane(), 'D': lane([])},
    {'B': lane(), 'D': lane([0, 0])}, {'A': lane(), 'C': lane([-1])},
    {'C': lane(), 'D': lane([1.5])}, {'A': {**lane(), 'volume_ml': 6}},
    {'A': {**lane(), 'volume_ml': 0.0001}}, {'D': lane(), 'A': lane([96])},
    {'A': lane(), 'B': lane(list(range(15))), 'C': lane(list(range(15)))},
])
def test_reject_invalid_timing(lanes):
    assert simulate(lanes, hold=200).status_code == 422


def test_latest_time_and_three_delayed():
    data = simulate({'A': lane(), 'B': lane([0]), 'C': lane([95]), 'D': lane([95])}, hold=200).json()
    assert data['hold_seconds'] == 200
    assert data['groups'][0]['hold_events'][-1] == dict(seconds=195, started=[], completed=['C', 'D'], active=[])


def test_simulation_payload_rejected_by_live_start():
    response = client.post('/api/test-automation/start', json={'lanes': {'A': lane()}, 'hold_seconds': 200})
    assert response.status_code == 422
