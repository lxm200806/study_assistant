import express from 'express'
import { authMiddleware } from '../middleware/auth'
import {
  createClassGroupHandler,
  createClassVipCodeHandler,
  getClassCapacityPlansHandler,
  getClassMeHandler,
  getClassVipCodePlansHandler,
  getOwnedClassGroupHandler,
  joinClassHandler,
  leaveClassHandler,
  redeemClassCapacityCodeHandler,
  redeemClassVipCodeHandler,
  removeClassMemberHandler
} from '../controllers/class.controller'
import { validateBody, validateParams } from '../validation/validate'
import {
  classCapacityCodeRedeemBodySchema,
  classGroupMemberParamsSchema,
  classGroupParamsSchema,
  classJoinBodySchema,
  classLeaveBodySchema,
  classVipCodeCreateBodySchema,
  classVipCodeRedeemBodySchema,
  createClassGroupBodySchema
} from '../validation/schemas'

const router = express.Router()

router.use(authMiddleware)

router.get('/capacity-plans', getClassCapacityPlansHandler)
router.get('/vip-code-plans', getClassVipCodePlansHandler)
router.get('/me', getClassMeHandler)
router.post('/groups', validateBody(createClassGroupBodySchema), createClassGroupHandler)
router.get('/groups/:id', validateParams(classGroupParamsSchema), getOwnedClassGroupHandler)
router.post(
  '/groups/:id/vip-codes',
  validateParams(classGroupParamsSchema),
  validateBody(classVipCodeCreateBodySchema),
  createClassVipCodeHandler
)
router.delete(
  '/groups/:id/members/:memberId',
  validateParams(classGroupMemberParamsSchema),
  removeClassMemberHandler
)
router.post('/join', validateBody(classJoinBodySchema), joinClassHandler)
router.post('/leave', validateBody(classLeaveBodySchema), leaveClassHandler)
router.post('/vip-codes/redeem', validateBody(classVipCodeRedeemBodySchema), redeemClassVipCodeHandler)
router.post(
  '/capacity-codes/redeem',
  validateBody(classCapacityCodeRedeemBodySchema),
  redeemClassCapacityCodeHandler
)

export default router
