import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import CachedImage from '@app/components/Common/CachedImage';
import Dropdown from '@app/components/Common/Dropdown';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import Modal from '@app/components/Common/Modal';
import PageTitle from '@app/components/Common/PageTitle';
import RowMenu from '@app/components/Common/RowMenu';
import SensitiveInput from '@app/components/Common/SensitiveInput';
import { LEVEL_MESSAGES } from '@app/components/PermissionEdit';
import { levelOf } from '@app/components/PermissionEdit/levels';
import BulkEditModal from '@app/components/UserList/BulkEditModal';
import PlexImportModal from '@app/components/UserList/PlexImportModal';
import { editableIds } from '@app/components/UserList/selection';
import useDebouncedState from '@app/hooks/useDebouncedState';
import { encodeURIExtraParams } from '@app/hooks/useDiscover';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import { useUpdateQueryParams } from '@app/hooks/useUpdateQueryParams';
import type { User } from '@app/hooks/useUser';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import {
  SERVER_NAMES,
  accountServers,
  mainServerOf,
} from '@app/utils/mediaServerAccounts';
import { Transition } from '@headlessui/react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '@heroicons/react/24/solid';
import { isStandInEmail, shownEmail } from '@server/constants/oidc';
import type { MediaServerKind } from '@server/constants/server';
import type { UserResultsResponse } from '@server/interfaces/api/userInterfaces';
import { hasPermission } from '@server/lib/permissions';
import axios from 'axios';
import { Field, Form, Formik } from 'formik';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MessageDescriptor } from 'react-intl';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import isEmail from 'validator/lib/isEmail';
import * as Yup from 'yup';
import JellyfinImportModal from './JellyfinImportModal';

const messages = defineMessages('components.UserList', {
  pagination: 'Pagination',
  users: 'Users',
  people: '{count, plural, one {# person} other {# people}}',
  importfrommediaserver: 'Import from {mediaServerName}',
  importusers: 'Import users',
  adduser: 'Add user',
  localaccount: 'Local account',
  requestcount:
    '{count, plural, =0 {None yet} one {# request} other {# requests}}',
  joined: 'Joined {date}',
  devicecount: '{count, plural, one {# device} other {# devices}}',
  devicesTip: 'Devices that get notifications',
  owner: 'Owner',
  custom: 'Custom',
  select: 'Select',
  stopselecting: 'Done',
  selectedcount: '{count} selected',
  bulkedit: 'Edit permissions',
  moreactions: 'More for {name}',
  deleteuser: 'Delete User',
  userdeleted: 'User deleted successfully!',
  userdeleteerror: 'Something went wrong while deleting the user.',
  deleteconfirm:
    'Delete this user? All their request data is permanently removed.',
  unfriendplex: 'Also remove them as a friend on Plex',
  unfriendplexTip:
    'Ends your Plex friendship, which stops sharing all your Plex servers with them',
  disableonserver: 'Also disable their {mediaServerName} account',
  disableonserverTip:
    'They can no longer sign in to {mediaServerName}; their account and watch history stay there',
  notdeleted: 'The user was not deleted: {detail}',
  createlocaluser: 'Create Local User',
  creating: 'Creating',
  create: 'Create',
  validationpasswordminchars: 'Use at least 8 characters',
  usercreatedfailed: 'Something went wrong while creating the user.',
  usercreatedfailedexisting: 'That email is already used by another user.',
  usercreatedsuccess: 'User created successfully!',
  username: 'Username',
  email: 'Email Address',
  password: 'Password',
  passwordinfodescription:
    'To email a generated password, set the application URL and turn on email notifications.',
  autogeneratepassword: 'Automatically Generate Password',
  autogeneratepasswordTip: 'Email a server-generated password to the user',
  validationUsername: 'Username required',
  validationEmail: 'Email required',
  sortCreatedAsc: 'Oldest first',
  sortCreatedDesc: 'Newest first',
  sortNameAsc: 'Name, A to Z',
  sortNameDesc: 'Name, Z to A',
  sortRequestsDesc: 'Most requests',
  sortRequestsAsc: 'Fewest requests',
  sortTypeAsc: 'Account type',
  sortTypeDesc: 'Account type, reversed',
  sortRoleAsc: 'Role',
  sortRoleDesc: 'Role, reversed',
  searchUsers: 'Search people',
  localLoginDisabled:
    'Signing in with <strong>Local accounts</strong> is turned off.',
});

type Sort =
  'created' | 'updated' | 'requests' | 'displayname' | 'usertype' | 'role';
type SortDirection = 'asc' | 'desc';

const SORTS: [`${Sort}-${SortDirection}`, MessageDescriptor][] = [
  ['created-asc', messages.sortCreatedAsc],
  ['created-desc', messages.sortCreatedDesc],
  ['displayname-asc', messages.sortNameAsc],
  ['displayname-desc', messages.sortNameDesc],
  ['requests-desc', messages.sortRequestsDesc],
  ['requests-asc', messages.sortRequestsAsc],
  ['role-asc', messages.sortRoleAsc],
  ['role-desc', messages.sortRoleDesc],
  ['usertype-asc', messages.sortTypeAsc],
  ['usertype-desc', messages.sortTypeDesc],
];

const UserList = () => {
  const intl = useIntl();
  const router = useRouter();
  const settings = useSettings();
  const { addToast } = useToasts();
  const { user: currentUser, hasPermission: currentHasPermission } = useUser();
  const [currentSort, setCurrentSort] = useState<Sort>('created');
  const [currentPageSize, setCurrentPageSize] = useState<number>(10);
  const [searchInput, searchQuery, setSearchInput] = useDebouncedState<string>(
    '',
    300
  );

  const page = router.query.page ? Number(router.query.page) : 1;
  const pageIndex = page - 1;
  const updateQueryParams = useUpdateQueryParams({ page: page.toString() });
  const previousSearchQueryRef = useRef<string | undefined>(undefined);
  const searchTypedRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const isSearchFocusedRef = useRef(false);

  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  const { data: pushCounts } = useSWR<
    { userId: number; deviceCount: number }[]
  >('/api/v1/user/pushSubscriptionCounts');

  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<UserResultsResponse>(
    `/api/v1/user?take=${currentPageSize}&skip=${
      pageIndex * currentPageSize
    }&sort=${currentSort}&sortDirection=${sortDirection}${
      searchQuery ? `&q=${encodeURIExtraParams(searchQuery)}` : ''
    }`,
    { keepPreviousData: true }
  );

  const handleSortChange = (value: string) => {
    const [sort, direction] = value.split('-') as [Sort, SortDirection];
    setCurrentSort(sort);
    setSortDirection(direction);
    updateQueryParams('page', '1');
  };

  const [isDeleting, setDeleting] = useState(false);
  const [importFrom, setImportFrom] = useState<MediaServerKind>();
  const importServers = settings.currentSettings.mediaServers.map(
    (server) => server.kind
  );
  const [deleteModal, setDeleteModal] = useState<{
    isOpen: boolean;
    user?: User;
  }>({
    isOpen: false,
  });
  const [fromMediaServer, setFromMediaServer] = useState(false);
  // Admins may also take them off the connected server their account is from.
  const deleteServer = deleteModal.user && mainServerOf(deleteModal.user);
  const canRemoveFromServer =
    currentHasPermission(Permission.ADMIN) &&
    !!deleteServer &&
    importServers.includes(deleteServer);
  const [createModal, setCreateModal] = useState<{
    isOpen: boolean;
  }>({
    isOpen: false,
  });
  const [showBulkEditModal, setShowBulkEditModal] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [ticked, setTicked] = useState<number[]>([]);
  const editable = useMemo(
    () => editableIds(data?.results ?? [], currentUser?.id),
    [data, currentUser?.id]
  );
  // Only people on this page: others can't be seen, or may be gone.
  const selectedUsers = useMemo(
    () => ticked.filter((id) => editable.includes(id)),
    [ticked, editable]
  );

  useEffect(() => {
    const filterString = window.localStorage.getItem('ul-filter-settings');

    if (filterString) {
      const filterSettings = JSON.parse(filterString);

      setCurrentSort(filterSettings.currentSort);
      setCurrentPageSize(filterSettings.currentPageSize);
      if (filterSettings.sortDirection) {
        setSortDirection(filterSettings.sortDirection);
      }
    }
  }, []);

  useEffect(() => {
    window.localStorage.setItem(
      'ul-filter-settings',
      JSON.stringify({
        currentSort,
        currentPageSize,
        sortDirection,
      })
    );
  }, [currentSort, currentPageSize, sortDirection]);

  useEffect(() => {
    // Only a typed search resets to page 1; a restored one keeps the page.
    if (
      searchTypedRef.current &&
      previousSearchQueryRef.current !== undefined &&
      previousSearchQueryRef.current !== searchQuery &&
      page > 1
    ) {
      updateQueryParams('page', '1');
    }
    previousSearchQueryRef.current = searchQuery;
  }, [searchQuery, page, updateQueryParams]);

  // Session storage keeps the search across Back without carrying it into a
  // later visit.
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem('ul-search');
      if (saved) {
        setSearchInput(saved);
      }
    } catch {
      // Unreadable storage means an empty search.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Skip the first save, which would overwrite the saved search before it is
  // restored.
  const skipFirstSearchSave = useRef(true);
  useEffect(() => {
    if (skipFirstSearchSave.current) {
      skipFirstSearchSave.current = false;
      return;
    }

    try {
      window.sessionStorage.setItem('ul-search', searchQuery);
    } catch {
      // Storage can be unavailable (private mode).
    }
  }, [searchQuery]);

  useEffect(() => {
    if (isSearchFocusedRef.current) {
      searchInputRef.current?.focus();
    }
  }, [data]);

  const isUserPermsEditable = (userId: number) =>
    userId !== 1 && userId !== currentUser?.id;
  const isAllUsersSelected =
    editable.length > 0 && selectedUsers.length === editable.length;
  const isUserSelected = (userId: number) => selectedUsers.includes(userId);
  const toggleAllUsers = () => setTicked(isAllUsersSelected ? [] : editable);
  const toggleUser = (userId: number) => {
    if (selectedUsers.includes(userId)) {
      setTicked((users) => users.filter((u) => u !== userId));
    } else {
      setTicked((users) => [...users, userId]);
    }
  };

  const deleteUser = async () => {
    setDeleting(true);

    try {
      await axios.delete(`/api/v1/user/${deleteModal.user?.id}`, {
        params:
          canRemoveFromServer && fromMediaServer
            ? { fromMediaServer: 'true' }
            : undefined,
      });

      addToast(intl.formatMessage(messages.userdeleted), {
        autoDismiss: true,
        appearance: 'success',
      });
      setDeleteModal({ isOpen: false, user: deleteModal.user });
    } catch (e) {
      const detail = axios.isAxiosError(e) && e.response?.data?.message;
      addToast(
        detail && fromMediaServer
          ? intl.formatMessage(messages.notdeleted, { detail })
          : intl.formatMessage(messages.userdeleteerror),
        { autoDismiss: true, appearance: 'error' }
      );
    } finally {
      setDeleting(false);
      revalidate();
    }
  };

  if (!data && !error) {
    return <LoadingSpinner />;
  }

  const CreateUserSchema = Yup.object().shape({
    username: Yup.string().required(
      intl.formatMessage(messages.validationUsername)
    ),
    email: Yup.string()
      .required(intl.formatMessage(messages.validationEmail))
      .test(
        'email',
        intl.formatMessage(messages.validationEmail),
        (value) => !value || isEmail(value, { require_tld: false })
      ),
    password: Yup.lazy((value) =>
      !value
        ? Yup.string()
        : Yup.string().min(
            8,
            intl.formatMessage(messages.validationpasswordminchars)
          )
    ),
  });

  if (!data) {
    return <LoadingSpinner />;
  }

  const hasNextPage = data.pageInfo.pages > pageIndex + 1;
  const hasPrevPage = pageIndex > 0;

  const passwordGenerationEnabled =
    settings.currentSettings.applicationUrl &&
    settings.currentSettings.emailEnabled;

  return (
    <>
      <PageTitle title={intl.formatMessage(messages.users)} />
      <Transition
        as="div"
        enter="transition-opacity duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
        show={deleteModal.isOpen}
      >
        <Modal
          onOk={() => deleteUser()}
          okText={
            isDeleting
              ? intl.formatMessage(globalMessages.deleting)
              : intl.formatMessage(globalMessages.delete)
          }
          okDisabled={isDeleting}
          okButtonType="danger"
          onCancel={() =>
            setDeleteModal({ isOpen: false, user: deleteModal.user })
          }
          title={intl.formatMessage(messages.deleteuser)}
          subTitle={deleteModal.user?.displayName}
        >
          {intl.formatMessage(messages.deleteconfirm)}
          {canRemoveFromServer && deleteServer && (
            <div className="mt-4 space-x-3 flex items-start">
              <input
                checked={fromMediaServer}
                id="fromMediaServer"
                className="mt-1 h-4 w-4 rounded-sm border-strong bg-field text-indigo-600"
                onChange={(e) => setFromMediaServer(e.target.checked)}
                type="checkbox"
              />
              <label htmlFor="fromMediaServer">
                <span className="block font-medium text-strong">
                  {deleteServer === 'plex'
                    ? intl.formatMessage(messages.unfriendplex)
                    : intl.formatMessage(messages.disableonserver, {
                        mediaServerName: SERVER_NAMES[deleteServer],
                      })}
                </span>
                <span className="block text-sm text-muted">
                  {deleteServer === 'plex'
                    ? intl.formatMessage(messages.unfriendplexTip)
                    : intl.formatMessage(messages.disableonserverTip, {
                        mediaServerName: SERVER_NAMES[deleteServer],
                      })}
                </span>
              </label>
            </div>
          )}
        </Modal>
      </Transition>

      <Transition
        as="div"
        enter="transition-opacity duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
        show={createModal.isOpen}
      >
        <Formik
          initialValues={{
            username: '',
            email: '',
            password: '',
            genpassword: false,
          }}
          validationSchema={CreateUserSchema}
          onSubmit={async (values) => {
            try {
              await axios.post('/api/v1/user', {
                username: values.username,
                email: values.email,
                password: values.genpassword ? null : values.password,
              });
              addToast(intl.formatMessage(messages.usercreatedsuccess), {
                appearance: 'success',
                autoDismiss: true,
              });
              setCreateModal({ isOpen: false });
            } catch (e) {
              addToast(
                intl.formatMessage(
                  e?.response?.data?.errors?.includes('USER_EXISTS')
                    ? messages.usercreatedfailedexisting
                    : messages.usercreatedfailed
                ),
                {
                  appearance: 'error',
                  autoDismiss: true,
                }
              );
            } finally {
              revalidate();
            }
          }}
        >
          {({
            errors,
            touched,
            isSubmitting,
            values,
            isValid,
            setFieldValue,
            handleSubmit,
          }) => {
            return (
              <Modal
                title={intl.formatMessage(messages.createlocaluser)}
                onOk={() => handleSubmit()}
                okText={
                  isSubmitting
                    ? intl.formatMessage(messages.creating)
                    : intl.formatMessage(messages.create)
                }
                okDisabled={isSubmitting || !isValid}
                okButtonType="primary"
                onCancel={() => setCreateModal({ isOpen: false })}
              >
                {!settings.currentSettings.localLogin && (
                  <Alert
                    title={intl.formatMessage(messages.localLoginDisabled, {
                      strong: (msg: React.ReactNode) => (
                        <strong className="font-semibold text-strong">
                          {msg}
                        </strong>
                      ),
                    })}
                    type="warning"
                  />
                )}
                {currentHasPermission(Permission.ADMIN) &&
                  !passwordGenerationEnabled && (
                    <Alert
                      title={intl.formatMessage(
                        messages.passwordinfodescription
                      )}
                      type="info"
                    />
                  )}
                <Form className="section">
                  <div className="form-row">
                    <label htmlFor="username" className="text-label">
                      {intl.formatMessage(messages.username)}
                      <span className="label-required">*</span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field id="username" name="username" type="text" />
                      </div>
                      {errors.username &&
                        touched.username &&
                        typeof errors.username === 'string' && (
                          <div className="error">{errors.username}</div>
                        )}
                    </div>
                  </div>
                  <div className="form-row">
                    <label htmlFor="email" className="text-label">
                      {intl.formatMessage(messages.email)}
                      <span className="label-required">*</span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field
                          id="email"
                          name="email"
                          type="text"
                          inputMode="email"
                          autoComplete="off"
                          data-form-type="other"
                          data-1pignore="true"
                          data-lpignore="true"
                          data-bwignore="true"
                        />
                      </div>
                      {errors.email &&
                        touched.email &&
                        typeof errors.email === 'string' && (
                          <div className="error">{errors.email}</div>
                        )}
                    </div>
                  </div>
                  <div
                    className={`form-row ${
                      passwordGenerationEnabled ? '' : 'opacity-50'
                    }`}
                  >
                    <label htmlFor="genpassword" className="checkbox-label">
                      {intl.formatMessage(messages.autogeneratepassword)}
                      <span className="label-tip">
                        {intl.formatMessage(messages.autogeneratepasswordTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <Field
                        type="checkbox"
                        id="genpassword"
                        name="genpassword"
                        disabled={!passwordGenerationEnabled}
                        onClick={() => setFieldValue('password', '')}
                      />
                    </div>
                  </div>
                  <div
                    className={`form-row ${
                      values.genpassword ? 'opacity-50' : ''
                    }`}
                  >
                    <label htmlFor="password" className="text-label">
                      {intl.formatMessage(messages.password)}
                      {!values.genpassword && (
                        <span className="label-required">*</span>
                      )}
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <SensitiveInput
                          as="field"
                          id="password"
                          name="password"
                          type="password"
                          autoComplete="new-password"
                          disabled={values.genpassword}
                        />
                      </div>
                      {errors.password &&
                        touched.password &&
                        typeof errors.password === 'string' && (
                          <div className="error">{errors.password}</div>
                        )}
                    </div>
                  </div>
                </Form>
              </Modal>
            );
          }}
        </Formik>
      </Transition>

      <Transition
        as="div"
        enter="transition-opacity duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
        show={showBulkEditModal}
      >
        <BulkEditModal
          onCancel={() => setShowBulkEditModal(false)}
          onComplete={() => {
            setShowBulkEditModal(false);
            setSelecting(false);
            setTicked([]);
            revalidate();
          }}
          selectedUserIds={selectedUsers}
          users={data.results}
        />
      </Transition>

      <Transition
        as="div"
        enter="transition-opacity duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
        show={!!importFrom}
      >
        {importFrom === 'plex' ? (
          <PlexImportModal
            onCancel={() => setImportFrom(undefined)}
            onComplete={() => {
              setImportFrom(undefined);
              revalidate();
            }}
          />
        ) : importFrom ? (
          <JellyfinImportModal
            kind={importFrom}
            onCancel={() => setImportFrom(undefined)}
            onComplete={() => {
              setImportFrom(undefined);
              revalidate();
            }}
          />
        ) : null}
      </Transition>

      <div className="mt-6 max-w-[67.5rem] text-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div>
            <h2
              className="text-2xl leading-8 font-bold text-strong"
              data-testid="page-header"
            >
              {intl.formatMessage(messages.users)}
            </h2>
            <p className="text-muted">
              {intl.formatMessage(messages.people, {
                count: data.pageInfo.results,
              })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 sm:gap-2.5">
            {(selecting || editable.length > 0) && (
              <Button
                buttonType="ghost"
                className="px-3 sm:px-4"
                onClick={() => {
                  setSelecting(!selecting);
                  setTicked([]);
                }}
              >
                {intl.formatMessage(
                  selecting ? messages.stopselecting : messages.select
                )}
              </Button>
            )}
            {importServers.length === 1 ? (
              <Button
                buttonType="ghost"
                className="px-3 sm:px-4"
                onClick={() => setImportFrom(importServers[0])}
              >
                {intl.formatMessage(messages.importfrommediaserver, {
                  mediaServerName: SERVER_NAMES[importServers[0]],
                })}
              </Button>
            ) : importServers.length > 1 ? (
              <Dropdown
                buttonType="ghost"
                text={intl.formatMessage(messages.importusers)}
              >
                {importServers.map((kind) => (
                  <Dropdown.Item
                    key={kind}
                    buttonType="ghost"
                    onClick={() => setImportFrom(kind)}
                  >
                    {intl.formatMessage(messages.importfrommediaserver, {
                      mediaServerName: SERVER_NAMES[kind],
                    })}
                  </Dropdown.Item>
                ))}
              </Dropdown>
            ) : null}
            <Button
              buttonType="primary"
              className="px-3 sm:px-4"
              onClick={() => setCreateModal({ isOpen: true })}
            >
              <PlusIcon />
              <span>{intl.formatMessage(messages.adduser)}</span>
            </Button>
          </div>
        </div>
        <div className="mb-3.5 flex flex-col justify-between gap-2.5 sm:flex-row">
          <input
            ref={searchInputRef}
            type="text"
            className="sm:max-w-[21.25rem]"
            placeholder={intl.formatMessage(messages.searchUsers)}
            value={searchInput}
            onChange={(e) => {
              searchTypedRef.current = true;
              setSearchInput(e.target.value);
            }}
            onFocus={() => {
              isSearchFocusedRef.current = true;
            }}
            onBlur={() => {
              isSearchFocusedRef.current = false;
            }}
            aria-label={intl.formatMessage(messages.searchUsers)}
          />
          <select
            id="sort"
            name="sort"
            aria-label={intl.formatMessage(globalMessages.sortBy)}
            className="flex-none sm:w-52"
            onChange={(e) => handleSortChange(e.target.value)}
            value={`${currentSort}-${sortDirection}`}
          >
            {SORTS.map(([value, label]) => (
              <option key={value} value={value}>
                {intl.formatMessage(label)}
              </option>
            ))}
          </select>
        </div>
        {selecting && (
          <div className="mb-3.5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-accent bg-accent/12 px-4 py-2.5 sm:px-[1.125rem]">
            <label className="mb-0 flex cursor-pointer items-center gap-3 font-medium text-strong">
              <input
                type="checkbox"
                id="selectAll"
                name="selectAll"
                checked={isAllUsersSelected}
                disabled={editable.length === 0}
                onChange={() => toggleAllUsers()}
              />
              {intl.formatMessage(globalMessages.selectAll)}
            </label>
            <span className="text-muted" aria-live="polite">
              {intl.formatMessage(messages.selectedcount, {
                count: selectedUsers.length,
              })}
            </span>
            <Button
              buttonType="primary"
              buttonSize="sm"
              className="ml-auto"
              onClick={() => setShowBulkEditModal(true)}
              disabled={selectedUsers.length === 0}
            >
              <PencilIcon />
              <span>{intl.formatMessage(messages.bulkedit)}</span>
            </Button>
          </div>
        )}
        {data.results.length === 0 ? (
          <p className="py-10 text-center text-muted">
            {intl.formatMessage(globalMessages.noresults)}
          </p>
        ) : (
          <ul className="settings-card">
            {data.results.map((user) => {
              const accountName =
                user.username ||
                user.jellyfinUsername ||
                user.embyUsername ||
                user.siloUsername ||
                user.plexUsername;
              const name =
                accountName ||
                (isStandInEmail(user.email) ? `#${user.id}` : user.email);
              const level = levelOf(
                user.permissions,
                settings.currentSettings.musicReady
              );
              const devices =
                pushCounts?.find((entry) => entry.userId === user.id)
                  ?.deviceCount ?? 0;
              const requests = intl.formatMessage(messages.requestcount, {
                count: user.requestCount,
              });
              // One before its first sign-in has its main server all the same.
              const main = mainServerOf(user);
              const servers = [
                ...(main ? [main] : []),
                ...accountServers(user).filter((kind) => kind !== main),
              ];

              return (
                <li
                  key={`user-list-${user.id}`}
                  data-testid="user-list-row"
                  className="settings-row"
                >
                  {selecting && (
                    <input
                      type="checkbox"
                      id={`user-list-select-${user.id}`}
                      name={`user-list-select-${user.id}`}
                      className={
                        isUserPermsEditable(user.id) ? '' : 'invisible'
                      }
                      disabled={!isUserPermsEditable(user.id)}
                      aria-label={intl.formatMessage(
                        globalMessages.selectItem,
                        { name: user.displayName }
                      )}
                      checked={isUserSelected(user.id)}
                      onChange={() => toggleUser(user.id)}
                    />
                  )}
                  {/* Hidden from keyboard and AT: duplicates the name link. */}
                  <Link
                    href={`/users/${user.id}`}
                    className="h-9 w-9 flex-none self-start md:self-center"
                    tabIndex={-1}
                    aria-hidden
                  >
                    <CachedImage
                      type="avatar"
                      className="h-9 w-9 rounded-full object-cover"
                      src={user.avatar}
                      alt=""
                      width={36}
                      height={36}
                    />
                  </Link>
                  <div className="min-w-0 flex-1 md:flex md:items-center md:gap-4">
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/users/${user.id}`}
                        className="settings-row-title hover:underline"
                        data-testid="user-list-username-link"
                      >
                        {name}
                      </Link>
                      <span className="settings-row-description">
                        {servers.length
                          ? servers.map((kind) => SERVER_NAMES[kind]).join(', ')
                          : intl.formatMessage(messages.localaccount)}
                        {shownEmail(accountName, user.email) &&
                          ` · ${user.email}`}
                        {devices > 0 && (
                          <span title={intl.formatMessage(messages.devicesTip)}>
                            {' · '}
                            {intl.formatMessage(messages.devicecount, {
                              count: devices,
                            })}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-[0.8125rem] text-muted md:mt-0 md:flex-none md:flex-nowrap md:gap-4">
                      <span className="md:w-26">
                        {user.id === 1
                          ? intl.formatMessage(messages.owner)
                          : intl.formatMessage(
                              level
                                ? LEVEL_MESSAGES[level].label
                                : messages.custom
                            )}
                      </span>
                      <span className="md:w-28">
                        {user.id === currentUser?.id ||
                        currentHasPermission(
                          [Permission.MANAGE_REQUESTS, Permission.REQUEST_VIEW],
                          { type: 'or' }
                        ) ? (
                          <Link
                            href={`/users/${user.id}/requests`}
                            className="hover:text-strong hover:underline"
                          >
                            {requests}
                          </Link>
                        ) : (
                          requests
                        )}
                      </span>
                      <span
                        className="md:w-32"
                        title={intl.formatDate(user.createdAt, {
                          year: 'numeric',
                          month: 'long',
                          day: 'numeric',
                        })}
                      >
                        {intl.formatMessage(messages.joined, {
                          date: intl.formatDate(user.createdAt, {
                            year: 'numeric',
                            month: 'short',
                          }),
                        })}
                      </span>
                    </div>
                  </div>
                  <RowMenu
                    label={intl.formatMessage(messages.moreactions, {
                      name: user.displayName,
                    })}
                    items={[
                      {
                        key: 'edit',
                        label: intl.formatMessage(globalMessages.edit),
                        icon: <PencilIcon />,
                        disabled: user.id === 1 && currentUser?.id !== 1,
                        onClick: () =>
                          router.push(
                            '/users/[userId]/settings',
                            `/users/${user.id}/settings`
                          ),
                      },
                      {
                        key: 'delete',
                        label: intl.formatMessage(globalMessages.delete),
                        icon: <TrashIcon />,
                        danger: true,
                        disabled:
                          user.id === 1 ||
                          (currentUser?.id !== 1 &&
                            hasPermission(Permission.ADMIN, user.permissions)),
                        onClick: () => {
                          setFromMediaServer(false);
                          setDeleteModal({ isOpen: true, user });
                        },
                      },
                    ]}
                  />
                </li>
              );
            })}
          </ul>
        )}
        {(data.pageInfo.results > 5 || page > 1) && (
          <nav
            className="mt-4 flex flex-col items-center gap-3 text-muted sm:flex-row"
            aria-label={intl.formatMessage(messages.pagination)}
          >
            <div className="hidden lg:flex lg:flex-1">
              <p className="text-sm">
                {data.results.length > 0 &&
                  intl.formatMessage(globalMessages.showingresults, {
                    from: pageIndex * currentPageSize + 1,
                    to:
                      data.results.length < currentPageSize
                        ? pageIndex * currentPageSize + data.results.length
                        : (pageIndex + 1) * currentPageSize,
                    total: data.pageInfo.results,
                    strong: (msg: React.ReactNode) => (
                      <span className="font-medium">{msg}</span>
                    ),
                  })}
              </p>
            </div>
            <div className="flex justify-center sm:flex-1 sm:justify-start lg:justify-center">
              <span>
                {intl.formatMessage(globalMessages.resultsperpage, {
                  pageSize: (
                    <select
                      id="pageSize"
                      aria-label={intl.formatMessage(globalMessages.pageSize)}
                      name="pageSize"
                      onChange={(e) => {
                        setCurrentPageSize(Number(e.target.value));
                        router
                          .push(router.pathname)
                          .then(() => window.scrollTo(0, 0));
                      }}
                      value={currentPageSize}
                      className="short inline"
                    >
                      <option value="5">5</option>
                      <option value="10">10</option>
                      <option value="25">25</option>
                      <option value="50">50</option>
                      <option value="100">100</option>
                    </select>
                  ),
                })}
              </span>
            </div>
            <div className="space-x-2 flex flex-auto justify-center sm:flex-1 sm:justify-end">
              <Button
                disabled={!hasPrevPage}
                onClick={() => updateQueryParams('page', (page - 1).toString())}
              >
                <ChevronLeftIcon />
                <span>{intl.formatMessage(globalMessages.previous)}</span>
              </Button>
              <Button
                disabled={!hasNextPage}
                onClick={() => updateQueryParams('page', (page + 1).toString())}
              >
                <span>{intl.formatMessage(globalMessages.next)}</span>
                <ChevronRightIcon />
              </Button>
            </div>
          </nav>
        )}
      </div>
    </>
  );
};

export default UserList;
