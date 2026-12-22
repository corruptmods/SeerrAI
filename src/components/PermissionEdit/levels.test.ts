import { hasPermission, Permission } from '@server/lib/permissions';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Level } from './levels';
import {
  exactLevelOf,
  levelOf,
  permissionSwitch,
  requestSwitch,
  togglePermission,
  toggleRequest,
  withLevel,
} from './levels';

const sum = (...permissions: Permission[]) =>
  permissions.reduce<number>((total, p) => total + p, 0);

const {
  ADMIN,
  REQUEST,
  REQUEST_MOVIE,
  REQUEST_TV,
  REQUEST_MUSIC,
  AUTO_APPROVE,
  AUTO_APPROVE_MOVIE,
  AUTO_APPROVE_TV,
  AUTO_APPROVE_MUSIC,
  AUTO_APPROVE_4K,
  AUTO_REQUEST,
  REQUEST_4K,
  MANAGE_REQUESTS,
  MANAGE_ISSUES,
  MANAGE_USERS,
  CREATE_ISSUES,
  VIEW_ISSUES,
  REQUEST_VIEW,
  VOTE,
} = Permission;

describe('levelOf', () => {
  it('names each level', () => {
    assert.equal(levelOf(REQUEST), 'request');
    assert.equal(levelOf(sum(REQUEST, AUTO_APPROVE)), 'trusted');
    assert.equal(
      levelOf(sum(REQUEST, MANAGE_REQUESTS, MANAGE_ISSUES)),
      'manager'
    );
    assert.equal(levelOf(ADMIN), 'admin');
    assert.equal(levelOf(sum(ADMIN, REQUEST)), 'admin');
  });

  it('is not changed by what someone sees, reports or may choose', () => {
    assert.equal(
      levelOf(sum(REQUEST, REQUEST_VIEW, CREATE_ISSUES, REQUEST_4K)),
      'request'
    );
    assert.equal(
      levelOf(sum(REQUEST, AUTO_APPROVE, AUTO_REQUEST, VIEW_ISSUES)),
      'trusted'
    );
  });

  it('is Custom when none fits', () => {
    assert.equal(levelOf(0), undefined);
    assert.equal(levelOf(REQUEST_MOVIE), undefined);
    assert.equal(levelOf(sum(REQUEST, AUTO_APPROVE_MOVIE)), undefined);
    assert.equal(levelOf(sum(REQUEST, AUTO_APPROVE_4K)), undefined);
    assert.equal(levelOf(sum(REQUEST, MANAGE_USERS)), undefined);
    assert.equal(levelOf(sum(REQUEST, MANAGE_REQUESTS)), undefined);
    assert.equal(levelOf(sum(MANAGE_REQUESTS, MANAGE_ISSUES)), undefined);
  });

  it('counts music only once it is set up', () => {
    const both = sum(REQUEST_MOVIE, REQUEST_TV);
    assert.equal(levelOf(both, false), 'request');
    assert.equal(levelOf(both, true), undefined);
    const approved = sum(REQUEST, AUTO_APPROVE_MOVIE, AUTO_APPROVE_TV);
    assert.equal(levelOf(approved, false), 'trusted');
    assert.equal(levelOf(sum(approved, AUTO_APPROVE_MUSIC), true), 'trusted');
  });
});

describe('withLevel', () => {
  const levels: Level[] = ['request', 'trusted', 'manager', 'admin'];
  const starts = [
    0,
    REQUEST_MOVIE,
    sum(ADMIN, MANAGE_USERS, AUTO_APPROVE_4K, AUTO_APPROVE_MUSIC),
    sum(REQUEST, AUTO_APPROVE_MOVIE, REQUEST_VIEW, VOTE),
  ];

  it('gives a value of that level from anywhere', () => {
    for (const start of starts) {
      for (const level of levels) {
        assert.equal(levelOf(withLevel(start, level)), level);
      }
    }
  });

  it('keeps what they see and takes what the level is without', () => {
    const manager = sum(
      REQUEST,
      MANAGE_REQUESTS,
      MANAGE_ISSUES,
      MANAGE_USERS,
      REQUEST_VIEW
    );
    assert.equal(withLevel(manager, 'request'), sum(REQUEST, REQUEST_VIEW));
    assert.equal(
      withLevel(manager, 'trusted'),
      sum(REQUEST, AUTO_APPROVE, REQUEST_VIEW)
    );
  });
});

describe('exactLevelOf', () => {
  it('is the level only with nothing added', () => {
    assert.equal(exactLevelOf(REQUEST), 'request');
    assert.equal(exactLevelOf(sum(REQUEST, VOTE)), 'request');
    assert.equal(
      exactLevelOf(sum(REQUEST_MOVIE, REQUEST_TV, REQUEST_MUSIC)),
      'request'
    );
    assert.equal(exactLevelOf(sum(REQUEST, CREATE_ISSUES)), undefined);
    assert.equal(
      exactLevelOf(
        sum(
          REQUEST,
          MANAGE_REQUESTS,
          MANAGE_ISSUES,
          AUTO_APPROVE,
          REQUEST_VIEW,
          CREATE_ISSUES
        )
      ),
      'manager'
    );
  });
});

describe('the Requesting switches', () => {
  it('turning one kind off leaves the others, music too', () => {
    const value = toggleRequest(REQUEST, 'request', 'tv');
    assert.equal(value, sum(REQUEST_MOVIE, REQUEST_MUSIC));
    assert.equal(toggleRequest(value, 'request', 'tv'), REQUEST);
  });

  it('never gives music that was not there', () => {
    assert.equal(
      toggleRequest(REQUEST_MOVIE, 'request', 'tv'),
      sum(REQUEST_MOVIE, REQUEST_TV)
    );
  });

  it('works past 32 bits', () => {
    const value = toggleRequest(sum(REQUEST), 'autoapprove', 'music');
    assert.equal(value, sum(REQUEST, AUTO_APPROVE_MUSIC));
    assert.equal(hasPermission(AUTO_APPROVE_MUSIC, value), true);
    assert.equal(toggleRequest(value, 'autoapprove', 'music'), REQUEST);
  });

  it('approval needs requesting, and comes with managing requests', () => {
    const off = { checked: false, disabled: true };
    const given = { checked: true, disabled: true };
    assert.deepEqual(requestSwitch(AUTO_APPROVE, 'autoapprove', 'tv'), off);
    assert.deepEqual(
      requestSwitch(sum(REQUEST_TV, AUTO_APPROVE), 'autoapprove', 'tv'),
      { checked: true, disabled: false }
    );
    assert.deepEqual(
      requestSwitch(sum(REQUEST, MANAGE_REQUESTS), 'autoapprove', 'tv'),
      given
    );
    assert.deepEqual(requestSwitch(MANAGE_REQUESTS, 'autoapprove', 'tv'), off);
    assert.deepEqual(requestSwitch(ADMIN, 'autoapprove4k', 'tv'), given);
  });

  it('4K is off while the server has none', () => {
    assert.deepEqual(requestSwitch(ADMIN, 'request4k', 'movie', false), {
      checked: false,
      disabled: true,
    });
  });
});

describe('the other switches', () => {
  it('come with what grants them', () => {
    assert.deepEqual(permissionSwitch(MANAGE_ISSUES, VIEW_ISSUES), {
      checked: true,
      disabled: true,
    });
    assert.deepEqual(permissionSwitch(VIEW_ISSUES, VIEW_ISSUES), {
      checked: true,
      disabled: false,
    });
    assert.deepEqual(permissionSwitch(0, MANAGE_USERS), {
      checked: false,
      disabled: false,
    });
  });

  it('turn over', () => {
    assert.equal(togglePermission(REQUEST, MANAGE_USERS), 40);
    assert.equal(togglePermission(40, MANAGE_USERS), REQUEST);
  });
});
