import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  SUBSCRIPTION_POOL_MAX_MEMBERS,
  SUBSCRIPTION_POOL_MODES,
  SUBSCRIPTION_POOL_NAME_MAX_LENGTH,
  type SubscriptionPoolMode,
} from '../routing-core/subscription-pool';

export class CreateSubscriptionPoolDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  provider!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(SUBSCRIPTION_POOL_NAME_MAX_LENGTH)
  name!: string;

  @IsIn(SUBSCRIPTION_POOL_MODES)
  mode!: SubscriptionPoolMode;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SUBSCRIPTION_POOL_MAX_MEMBERS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  members!: string[];
}

export class UpdateSubscriptionPoolDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(SUBSCRIPTION_POOL_NAME_MAX_LENGTH)
  name?: string;

  @IsOptional()
  @IsIn(SUBSCRIPTION_POOL_MODES)
  mode?: SubscriptionPoolMode;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SUBSCRIPTION_POOL_MAX_MEMBERS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  members?: string[];
}

export class SubscriptionPoolIdParamDto {
  @IsUUID()
  id!: string;
}
