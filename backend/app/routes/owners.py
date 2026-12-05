from fastapi import APIRouter, Depends, HTTPException, status
from typing import List, Optional

from ..models.owner import Owner
from ..models.property import Property
from ..models.user import User, UserRole
from ..schemas.owner import (
    OwnerBulkLinkItem,
    OwnerBulkLinkResponse,
    OwnerCreate,
    OwnerResponse,
    OwnerUpdate,
)
from ..dependencies.auth import require_admin
from ..services.ownership_service import sync_owner_cache, validate_user_link
from ..utils.links import link_id
from ..utils.names import person_name_key

router = APIRouter()


def _phone_key(value) -> str:
    return "".join(char for char in str(value or "") if char.isdigit())


def _owner_response(owner: Owner) -> OwnerResponse:
    return OwnerResponse(
        id=str(owner.id),
        full_name=owner.full_name,
        phone=owner.phone,
        email=owner.email,
        user_id=link_id(owner.user),
        is_active=owner.is_active,
    )


async def _get_owner(owner_id: str) -> Owner:
    owner = await Owner.get(owner_id)
    if not owner:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Propietario no encontrado",
        )
    return owner


async def _get_linkable_user(user_id: str) -> User:
    user = await User.get(user_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Usuario no encontrado",
        )
    if user.role != UserRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El usuario seleccionado no es propietario",
        )
    return user


@router.get("/", response_model=List[OwnerResponse])
async def get_owners(
    search: Optional[str] = None,
    current_user: User = Depends(require_admin),
):
    owners = await Owner.find_all().to_list()

    if search:
        term = search.strip().lower()
        name_term = person_name_key(search)
        owners = [
            owner
            for owner in owners
            if name_term in person_name_key(owner.full_name)
            or term in (owner.phone or "").lower()
            or term in (str(owner.email) if owner.email else "").lower()
        ]

    return [_owner_response(owner) for owner in owners]


@router.post("/", response_model=OwnerResponse, status_code=status.HTTP_201_CREATED)
async def create_owner(
    owner_data: OwnerCreate,
    current_user: User = Depends(require_admin),
):
    owner = Owner(
        full_name=owner_data.full_name,
        phone=owner_data.phone,
        email=owner_data.email,
    )

    if owner_data.user_id:
        user = await _get_linkable_user(owner_data.user_id)
        try:
            await validate_user_link(owner, user)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
        owner.user = user

    await owner.insert()
    return _owner_response(owner)


@router.post("/bulk-link", response_model=OwnerBulkLinkResponse)
async def bulk_link_owners(current_user: User = Depends(require_admin)):
    owners = await Owner.find_all().to_list()
    users = await User.find_all().to_list()

    users_by_email = {str(user.email).lower(): user for user in users}
    users_by_phone: dict[str, list[User]] = {}
    for user in users:
        key = _phone_key(user.phone)
        if key:
            users_by_phone.setdefault(key, []).append(user)

    linked_user_ids = {
        linked for linked in (link_id(owner.user) for owner in owners) if linked
    }

    result = OwnerBulkLinkResponse(
        linked=0,
        skipped_no_contact=0,
        skipped_no_match=0,
        skipped_not_owner=0,
        skipped_inactive_user=0,
        skipped_user_linked=0,
    )

    for owner in owners:
        if owner.user:
            continue

        user = None
        matched_by = None
        email_key = str(owner.email).lower() if owner.email else None
        phone_key = _phone_key(owner.phone)

        if email_key:
            user = users_by_email.get(email_key)
            matched_by = "email" if user else None
        if user is None and phone_key:
            phone_matches = users_by_phone.get(phone_key, [])
            if len(phone_matches) == 1:
                user = phone_matches[0]
                matched_by = "phone"

        if user is None:
            if not email_key and not phone_key:
                result.skipped_no_contact += 1
            else:
                result.skipped_no_match += 1
            continue

        if user.role != UserRole.OWNER:
            result.skipped_not_owner += 1
            continue
        if not user.is_active:
            result.skipped_inactive_user += 1
            continue
        if str(user.id) in linked_user_ids:
            result.skipped_user_linked += 1
            continue

        owner.user = user
        await owner.save()
        linked_user_ids.add(str(user.id))
        result.linked += 1
        result.items.append(
            OwnerBulkLinkItem(
                owner_id=str(owner.id),
                owner_name=owner.full_name,
                user_id=str(user.id),
                user_email=user.email,
                matched_by=matched_by,
            )
        )

    return result


@router.get("/{owner_id}", response_model=OwnerResponse)
async def get_owner(
    owner_id: str,
    current_user: User = Depends(require_admin),
):
    return _owner_response(await _get_owner(owner_id))


@router.put("/{owner_id}", response_model=OwnerResponse)
async def update_owner(
    owner_id: str,
    owner_update: OwnerUpdate,
    current_user: User = Depends(require_admin),
):
    owner = await _get_owner(owner_id)
    update_data = owner_update.model_dump(exclude_unset=True)

    if "user_id" in update_data:
        user_id = update_data.pop("user_id")
        if user_id:
            user = await _get_linkable_user(user_id)
            try:
                await validate_user_link(owner, user)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
                )
            owner.user = user
        else:
            owner.user = None

    for field, value in update_data.items():
        setattr(owner, field, value)

    await owner.save()
    await sync_owner_cache(owner)
    return _owner_response(owner)


@router.delete("/{owner_id}")
async def delete_owner(
    owner_id: str,
    current_user: User = Depends(require_admin),
):
    owner = await _get_owner(owner_id)
    linked_properties = await Property.find(
        {"$or": [{"owners": owner.id}, {"primary_owner": owner.id}]}
    ).count()
    if linked_properties:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El propietario está ligado a una o más propiedades",
        )

    await owner.delete()
    return {"message": "Propietario eliminado correctamente"}
