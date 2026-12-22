import { Permission } from '@server/lib/permissions';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { editableIds, sharedPermissions } from './selection';

describe('editableIds', () => {
  it('leaves out the owner and the viewer', () => {
    assert.deepEqual(
      editableIds([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }], 3),
      [2, 4]
    );
  });
});

describe('sharedPermissions', () => {
  const admin = { permissions: Permission.ADMIN };
  const requester = { permissions: Permission.REQUEST };

  it('is what everyone has', () => {
    assert.equal(sharedPermissions([requester, requester]), Permission.REQUEST);
    assert.equal(
      sharedPermissions([
        admin,
        { permissions: Permission.ADMIN + Permission.REQUEST },
      ]),
      Permission.ADMIN
    );
  });

  it('is nothing for a mix, whoever comes first', () => {
    assert.equal(sharedPermissions([admin, requester]), undefined);
    assert.equal(sharedPermissions([requester, admin]), undefined);
  });

  it('is nothing for nobody', () => {
    assert.equal(sharedPermissions([]), undefined);
  });
});
